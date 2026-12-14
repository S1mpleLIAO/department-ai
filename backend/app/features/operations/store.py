"""All connections are request-scoped. Stock postings serialize on the material."""
import hashlib
from uuid import uuid4
from fastapi import HTTPException
from .schemas import Movement

# A deletion is a server-generated step. Preserve historical stock references.
VISIBLE = """NOT EXISTS (SELECT 1 FROM ops_steps deleted
    WHERE deleted.space_id=t.space_id AND deleted.ticket_id=t.id AND deleted.kind='删除报修')"""


def lock_ticket(conn, ticket_id):
    row=one(conn.execute("SELECT * FROM ops_tickets WHERE id=%s FOR UPDATE",(ticket_id,)))
    # Recheck after obtaining the lock, including when another transaction just deleted it.
    one(conn.execute("SELECT 1 FROM ops_tickets t WHERE t.id=%s AND "+VISIBLE,(ticket_id,)))
    return row


ON_HAND = ("可用","待核实","故障")
BALANCES = """
 SELECT m.*, coalesce(b.good,0) AS good,coalesce(b.bad,0) AS bad,
 coalesce(b.pending,0) AS pending,coalesce(b.repair,0) AS repair
 FROM ops_materials m LEFT JOIN LATERAL (
 SELECT sum(qty*((destination='可用')::int-(source='可用')::int)) good,
 sum(qty*((destination='故障')::int-(source='故障')::int)) bad,
 sum(qty*((destination='待核实')::int-(source='待核实')::int)) pending,
 sum(qty*((destination='送修中')::int-(source='送修中')::int)) repair
 FROM ops_movements WHERE material_id=m.id AND space_id=m.space_id
 ) b ON true
"""
LOG = """SELECT f.*,u.display_name AS actor, m.name AS material_name,m.measure,
 a.serial AS original_sn,b.serial AS returned_sn,t.title AS ticket_title,n.name AS ticket_node FROM ops_movements f
 LEFT JOIN ops_tickets t ON t.id=f.ticket_id AND t.space_id=f.space_id
 LEFT JOIN ops_nodes n ON n.id=t.node_id AND n.space_id=t.space_id
 JOIN users u ON u.id=f.actor_id JOIN ops_materials m ON m.id=f.material_id AND m.space_id=f.space_id
 LEFT JOIN ops_units a ON a.id=f.unit_id AND a.space_id=f.space_id
 LEFT JOIN ops_units b ON b.id=f.returned_unit_id AND b.space_id=f.space_id"""


def one(cursor):
    row=cursor.fetchone()
    if not row:
        raise HTTPException(404,"当前空间没有此记录")
    return row


def check(ok,message):
    if not ok:
        raise HTTPException(409,message)


def materials(conn,query,offset):
    terms=query.lower().split()
    # strpos treats wildcard characters in a serial number literally.
    return conn.execute(BALANCES+"""
      WHERE NOT EXISTS (SELECT 1 FROM unnest(%s::text[]) t WHERE strpos(lower(m.name||' '||m.note),t)=0)
      OR EXISTS (SELECT 1 FROM ops_units u WHERE u.space_id=m.space_id AND u.material_id=m.id
        AND NOT EXISTS (SELECT 1 FROM unnest(%s::text[]) t
          WHERE strpos(lower(m.name||' '||m.note||' '||u.serial||' '||u.vendor),t)=0))
      ORDER BY m.name,m.id LIMIT 51 OFFSET %s""",(terms,terms,offset)).fetchall()


def post(conn,d:Movement,actor):
    material=one(conn.execute("SELECT * FROM ops_materials WHERE id=%s FOR UPDATE",(d.material_id,)))
    batch = d.serials is not None
    check(not batch or material["tracked"], "按数量管理的物料无需登记序列号")
    # Preserve idempotency hashes already recorded before batch receipts existed.
    omitted = {key for key in ("serials", "expected_count") if getattr(d, key) is None}
    def checksum(movement):
        return hashlib.sha256(movement.model_dump_json(exclude=omitted).encode()).hexdigest()

    default_receipt = d.kind in ("入库", "盘盈") and "condition" not in d.model_fields_set
    if default_receipt:
        d = d.model_copy(update={"condition": "可用"})
    digest = checksum(d)
    existing=conn.execute("SELECT * FROM ops_movements WHERE id=%s",(d.id,)).fetchone()
    if existing:
        if default_receipt and existing["destination"] == "待核实":
            digest = checksum(d.model_copy(update={"condition": "待核实"}))
        check(existing["payload_hash"]==digest and existing["actor_id"]==actor,"单据编号已被使用")
        return {"id":d.id, "qty":d.qty, "balance_after":existing["balance_after"]} if batch else existing
    stock=one(conn.execute(BALANCES+" WHERE m.id=%s",(d.material_id,)))
    counts=dict(zip(ON_HAND,(stock["good"],stock["pending"],stock["bad"])))
    if d.expected_count is not None:
        check(not material["tracked"], "请按实物逐件清点")
        check(counts[d.condition] == d.expected_count, "库存已变动，请关闭窗口并刷新后重新清点")
    if not batch:
        return post_one(conn, d, material, counts, digest)

    # Each physical unit keeps its own movement and reversal history. The final
    # movement carries the request id and checksum for retrying the whole receipt.
    for index in range(d.qty):
        serial = d.serials[index] if index < len(d.serials) else ""
        entry = d.model_copy(update={
            "id": d.id if index == d.qty-1 else uuid4(), "qty":1, "serial":serial, "serials":None
        })
        saved = post_one(conn, entry, material, counts, digest)
        counts[d.condition] += 1
    return {"id":d.id, "qty":d.qty, "balance_after":saved["balance_after"]}


def post_one(conn,d,material,counts,digest):
    check(not material["tracked"] or d.qty==1,"逐件物料每笔登记一个实物")
    prior=None
    if d.original_id:
        prior=one(conn.execute("SELECT * FROM ops_movements WHERE id=%s AND material_id=%s",(d.original_id,d.material_id)))
    kind=d.kind
    check(bool(prior)==(kind in ("冲销","厂家换新","原件修回")),"请核对原单据")
    if prior and prior["ticket_id"] and d.ticket_id:
        check(d.ticket_id==prior["ticket_id"],"返还或撤销时应沿用原工单")
    if kind in ("领用","送修"):
        check(d.recipient,"请填写领用人或送修接收方")
    if d.ticket_id and not (prior and prior["ticket_id"]==d.ticket_id):
        lock_ticket(conn,d.ticket_id)
    source,dest={
        "期初":("外部",d.condition),"入库":("外部",d.condition),"盘盈":("外部",d.condition),
        "领用":(d.condition,"已领用"),"故障交回":("已领用" if d.unit_id else "外部","故障"),
        "送修":("故障","送修中"),"盘亏":(d.condition,"已移出"),"状态核实":(d.condition,d.result)
    }.get(kind,("送修中","可用"))
    unit_id=d.unit_id
    returned=None
    qty=d.qty
    if kind=="冲销":
        latest=one(conn.execute("""SELECT f.id FROM ops_movements f WHERE f.material_id=%s AND f.kind<>'冲销'
          AND NOT EXISTS(SELECT 1 FROM ops_movements r WHERE r.reversal_of=f.id)
          ORDER BY f.created_at DESC,f.id DESC LIMIT 1""",(d.material_id,)))
        check(latest["id"]==prior["id"] and prior["kind"]!="冲销","只能撤销该物料最新的有效记录")
        source,dest=prior["destination"],prior["source"]
        unit_id,returned,qty=prior["unit_id"],prior["returned_unit_id"],prior["qty"]
    elif prior:
        check(material["tracked"] and prior["kind"]=="送修","请从对应送修单办理返还")
        # Only the latest effective dispatch for this unit can be received.
        latest=one(conn.execute("""SELECT f.id FROM ops_movements f WHERE material_id=%s AND unit_id=%s
          AND kind='送修' AND NOT EXISTS (SELECT 1 FROM ops_movements r WHERE r.reversal_of=f.id)
          ORDER BY created_at DESC LIMIT 1""",(d.material_id,prior["unit_id"])))
        check(latest["id"]==prior["id"],"请选择该实物本次送修记录")
        check(not d.unit_id or d.unit_id==prior["unit_id"],"所选实物与送修单不一致")
        unit_id=prior["unit_id"]
    if source in counts:
        check(counts[source]>=qty,"该状态的库存数量不足")
    check(source!=dest,"状态没有变化")
    if kind=="领用":
        check(source!="故障" and (not material["tracked"] or source=="可用"),"请先核实可用状态")
    if material["tracked"]:
        def add_unit(state,serial):
            # A cancelled receipt keeps its audit trail and SN. Correcting it
            # reuses that unit; a written-off or exchanged unit stays retired.
            if serial:
                cancelled=conn.execute("""SELECT u.id FROM ops_units u
                  JOIN LATERAL (SELECT f.* FROM ops_movements f WHERE f.material_id=u.material_id
                     AND u.id IN (f.unit_id,f.returned_unit_id) ORDER BY f.created_at DESC LIMIT 1) last ON true
                  JOIN ops_movements original ON original.id=last.reversal_of AND original.space_id=u.space_id
                  WHERE u.material_id=%s AND lower(u.serial)=lower(%s) AND u.state='已移出'
                  AND (original.source='外部' OR original.returned_unit_id=u.id)""",(d.material_id,serial)).fetchone()
                if cancelled:
                    conn.execute("UPDATE ops_units SET state=%s,revision=revision+1 WHERE id=%s",(state,cancelled["id"]))
                    return cancelled["id"]
            return one(conn.execute("INSERT INTO ops_units(material_id,state,serial) VALUES(%s,%s,%s) RETURNING id",
                                    (d.material_id,state,serial)))["id"]
        if kind!="冲销" and source=="外部":
            check(not unit_id,"新件入库请使用新实物记录")
            unit_id=add_unit(dest,d.serial)
        else:
            unit=one(conn.execute("SELECT * FROM ops_units WHERE material_id=%s AND id=%s FOR UPDATE",(d.material_id,unit_id)))
            if kind=="冲销" and returned:
                conn.execute("UPDATE ops_units SET state='已移出',revision=revision+1 WHERE id=%s",(returned,))
                check(unit["state"]=="已移出","原件状态已经变更")
            else:
                check(unit["state"]==source,"实物状态与单据不符")
            state="已移出" if dest=="外部" else dest
            serial=unit["serial"]
            if kind=="厂家换新":
                check(d.serial and d.serial.casefold()!=serial.casefold(),"请填写换新件的独立序列号")
                returned=add_unit("可用",d.serial)
                state="已移出"
            if kind=="原件修回":
                check(not serial or not d.serial or d.serial.casefold()==serial.casefold(),"原件修回的序列号不一致")
                serial=serial or d.serial
            conn.execute("UPDATE ops_units SET state=%s,serial=%s,revision=revision+1 WHERE id=%s",(state,serial,unit_id))
    else:
        check(not unit_id and not d.serial and kind not in ("送修","厂家换新","原件修回"),"该物料按数量管理")
    after=sum(counts.values())+qty*(int(dest in counts)-int(source in counts))
    return one(conn.execute("""INSERT INTO ops_movements(id,material_id,kind,qty,source,destination,
        unit_id,returned_unit_id,ticket_id,original_id,reversal_of,recipient,note,balance_after,payload_hash)
        VALUES(%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s) RETURNING *""",
        (d.id,d.material_id,kind,qty,source,dest,unit_id,returned,d.ticket_id or (prior and prior["ticket_id"]),
         d.original_id,d.original_id if kind=="冲销" else None,d.recipient,d.note,after,digest)))
