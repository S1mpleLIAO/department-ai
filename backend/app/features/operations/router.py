from base64 import b64decode
from binascii import Error as Base64Error
from contextlib import contextmanager
from io import BytesIO
from pathlib import Path
from uuid import UUID, uuid4

from fastapi import APIRouter, HTTPException, Query, Request
from fastapi.responses import FileResponse
from PIL import Image, UnidentifiedImageError
from psycopg.types.json import Jsonb

from .schemas import Evidence, StagedEvidence, Material, Movement, Node, StepUpdate, Ticket, TicketEdit, Unit
from .store import LOG, VISIBLE, lock_ticket, check, materials, one, post

router = APIRouter(prefix="/api/operations",tags=["operations"])
TICKETS = """SELECT t.*,n.site,n.name AS node FROM ops_tickets t JOIN ops_nodes n
 ON n.space_id=t.space_id AND n.id=t.node_id WHERE """ + VISIBLE


def page(rows):
    return {"items":rows[:50],"more":len(rows)>50}


@router.get("/nodes")
def nodes(request:Request):
    with request.state.pool.connection() as conn:
        return conn.execute("SELECT * FROM ops_nodes ORDER BY site,length(name),name").fetchall()


@router.post("/nodes",status_code=201)
def add_node(data:Node,request:Request):
    with request.state.pool.connection() as conn:
        parts=Jsonb(list(dict.fromkeys(data.parts))) if data.parts is not None else None
        return one(conn.execute("INSERT INTO ops_nodes(site,name,parts) VALUES(%s,%s,coalesce(%s,ops_b200_parts())) RETURNING *",
                                (data.site,data.name,parts)))


@router.put("/nodes/{id}")
def edit_node(id:UUID,data:Node,request:Request):
    with request.state.pool.connection() as conn:
        saved=conn.execute("""UPDATE ops_nodes SET parts=%s,revision=revision+1 WHERE id=%s AND revision=%s
          AND name=%s AND site=%s RETURNING *""",(Jsonb(list(dict.fromkeys(data.parts or []))),id,data.revision,data.name,data.site)).fetchone()
        check(saved,"配置已变更，请刷新后重试")
        return saved


@router.get("/materials")
def list_materials(request:Request,q:str=Query("",max_length=200),offset:int=Query(0,ge=0)):
    with request.state.pool.connection() as conn:
        return page(materials(conn,q.strip(),offset))


@router.post("/materials",status_code=201)
def new_material(data:Material,request:Request):
    with request.state.pool.connection() as conn:
        return one(conn.execute("INSERT INTO ops_materials(name,measure,tracked,note) VALUES(%s,%s,%s,%s) RETURNING *",
                                (data.name,data.measure,data.tracked,data.note)))


@router.get("/materials/{id}/units")
def units(id:UUID,request:Request,q:str=Query("",max_length=200),offset:int=Query(0,ge=0)):
    with request.state.pool.connection() as conn:
        m=one(conn.execute("SELECT * FROM ops_materials WHERE id=%s",(id,)))
        return page(conn.execute("""SELECT * FROM ops_units u WHERE material_id=%s
            AND NOT EXISTS(SELECT 1 FROM unnest(%s::text[]) t WHERE strpos(lower(%s||' '||u.serial||' '||u.vendor),t)=0)
            ORDER BY serial,id LIMIT 51 OFFSET %s""",(id,q.lower().split(),m["name"]+" "+m["note"],offset)).fetchall())


@router.put("/units/{id}")
def edit_unit(id:UUID,data:Unit,request:Request):
    with request.state.pool.connection() as conn:
        row=conn.execute("""UPDATE ops_units SET serial=%s,vendor=%s,warranty_end=%s,revision=revision+1
          WHERE id=%s AND revision=%s AND (serial='' OR lower(serial)=lower(%s)) RETURNING *""",
                         (data.serial,data.vendor,data.warranty_end,id,data.revision,data.serial)).fetchone()
        check(row,"实物信息已变动或原序列号已登记")
        return row


@router.get("/movements")
def movements(request:Request,material:UUID|None=None,unit:UUID|None=None,ticket:UUID|None=None,offset:int=Query(0,ge=0)):
    filters=[]
    args=[]
    for value,expression in ((material,"f.material_id=%s"),(unit,"%s IN (f.unit_id,f.returned_unit_id)"),(ticket,"f.ticket_id=%s")):
        if value:
            filters.append(expression)
            args.append(value)
    with request.state.pool.connection() as conn:
        return page(conn.execute(LOG+" WHERE "+(" AND ".join(filters) or "true")+
                                 " ORDER BY f.created_at DESC,f.id LIMIT 51 OFFSET %s",(*args,offset)).fetchall())


@router.post("/movements",status_code=201)
def movement(data:Movement,request:Request):
    with request.state.pool.connection() as conn:
        return post(conn,data,request.state.principal.user_id)


@router.get("/tickets")
def tickets(request:Request,offset:int=Query(0,ge=0)):
    with request.state.pool.connection() as conn:
        return page(conn.execute(TICKETS+" ORDER BY t.created_at DESC,t.id LIMIT 51 OFFSET %s",(offset,)).fetchall())


@router.get("/tickets/{id}")
def ticket(id:UUID,request:Request):
    with request.state.pool.connection() as conn:
        t=one(conn.execute(TICKETS+" AND t.id=%s",(id,)))
        t["steps"]=conn.execute("SELECT * FROM ops_steps WHERE ticket_id=%s ORDER BY created_at,id",(id,)).fetchall()
        return t


@contextmanager
def evidence_transaction(request):
    written=[]
    try:
        with request.state.pool.connection() as conn:
            yield conn,written
    except Exception:
        for path in written:
            path.unlink(missing_ok=True)
        raise


def save_picture(item,path):
    try:
        raw=b64decode(item.data,validate=True)
        if len(raw)>2*1024*1024:raise HTTPException(422,"每张截图最多 2 MB")
        with Image.open(BytesIO(raw)) as image:
            if image.format not in ("PNG","JPEG","WEBP") or image.width*image.height>16_000_000:
                raise ValueError()
            image.load()
            picture=image.convert("RGB")
    except (Base64Error,ValueError,OSError,UnidentifiedImageError,Image.DecompressionBombError):
        raise HTTPException(422,"截图格式或尺寸不支持")
    picture.save(path,"JPEG",quality=90)


def staging_dir(request):
    return request.state.settings.data_dir/"operations"/".uploads"/str(request.state.principal.user_id)


@router.post("/evidence/report")
@router.post("/evidence/review")
def stage_evidence(items:list[Evidence],request:Request):
    # Scope temporary images to the authenticated company and user.
    from time import time
    folder=staging_dir(request)
    folder.mkdir(mode=0o700,parents=True,exist_ok=True)
    cutoff=time()-86400
    for path in folder.glob("*.jpg"):
        try:
            if path.stat().st_mtime<cutoff:path.unlink()
        except FileNotFoundError:
            pass
    staged=[]
    try:
        for item in items:
            token=uuid4()
            staged.append({"name":item.name,"upload_id":token})
            save_picture(item,folder/(str(token)+".jpg"))
    except Exception:
        for f in staged:
            (folder/(str(f["upload_id"])+".jpg")).unlink(missing_ok=True)
        raise
    return staged


def add_step(conn,request,written,ticket_id,kind,d,record_title=""):
    files=[]
    folder=request.state.settings.data_dir/"operations"/str(ticket_id)
    for item in d.images:
        folder.mkdir(mode=0o700,parents=True,exist_ok=True)
        file_id=str(uuid4())
        path=folder/(file_id+".jpg")
        written.append(path)
        if isinstance(item,StagedEvidence):
            try:
                (staging_dir(request)/(str(item.upload_id)+".jpg")).rename(path)
            except FileNotFoundError:
                raise HTTPException(422,"临时截图已失效，请重新保存")
        else:
            save_picture(item,path)
        files.append({"id":file_id,"name":item.name})
    conn.execute("""INSERT INTO ops_steps(ticket_id,kind,body,operator,performed,files,record_title)
      VALUES(%s,%s,%s,%s,%s,%s,%s)""",(ticket_id,kind,d.body,d.operator,d.performed,Jsonb(files),record_title))


def selected(conn,node_id,parts,previous=()):
    node=one(conn.execute("SELECT parts FROM ops_nodes WHERE id=%s",(node_id,)))
    check(set(parts)<=set(node["parts"])|set(previous),"所选部件已变化，请核对节点配置")
    return Jsonb(list(dict.fromkeys(parts)))


@router.post("/tickets",status_code=201)
def create_ticket(d:Ticket,request:Request):
    with evidence_transaction(request) as (conn,written):
        t=one(conn.execute("""INSERT INTO ops_tickets(node_id,title,parts,discovered,owner_name,next_step)
          VALUES(%s,%s,%s,%s,%s,%s) RETURNING id""",
          (d.node_id,d.title,selected(conn,d.node_id,d.parts or []),d.performed,d.owner_name,d.next_step)))
        add_step(conn,request,written,t["id"],"新建报修",d)
        return t


@router.delete("/tickets/{id}")
def delete_ticket(id:UUID,last_step:UUID,request:Request):
    with request.state.pool.connection() as conn:
        lock_ticket(conn,id)
        latest=one(conn.execute("SELECT id FROM ops_steps WHERE ticket_id=%s ORDER BY created_at DESC,id DESC LIMIT 1",(id,)))
        check(latest["id"]==last_step,"工单已有新记录，请刷新详情后再确认删除")
        conn.execute("""INSERT INTO ops_steps(ticket_id,kind,operator,performed,body)
            VALUES(%s,'删除报修',%s,clock_timestamp(),'删除报修记录，保留历史库存流水')""",
            (id,request.state.identity_row["display_name"]))
        return {"id":id,"deleted":True}


@router.put("/tickets/{id}")
def edit_ticket(id:UUID,d:TicketEdit,request:Request):
    with request.state.pool.connection() as conn:
        t=lock_ticket(conn,id)
        locked=t["status"]!="处理中"
        request.state.principal.require(request.state.space,
            "operations.close_ticket" if locked else "operations.report_update")
        latest=one(conn.execute("SELECT id FROM ops_steps WHERE ticket_id=%s ORDER BY created_at DESC,id DESC LIMIT 1",(id,)))
        check(latest["id"]==d.last_step,"工单已有新记录，请重新打开详情后修改")
        check(t["status"]!="已归档" or d.next_step==t["next_step"],"已归档工单不能修改下一步")
        changes=[f"{label}：{t[key]} → {getattr(d,key)}" for key,label in
                 (("title","标题"),("owner_name","负责人"),("next_step","下一步")) if t[key]!=getattr(d,key)]
        if changes:
            conn.execute("UPDATE ops_tickets SET title=%s,owner_name=%s,next_step=%s WHERE id=%s",
                         (d.title,d.owner_name,d.next_step,id))
            conn.execute("""INSERT INTO ops_steps(ticket_id,kind,operator,performed,body)
                VALUES(%s,'修改基本信息',%s,clock_timestamp(),%s)""",
                (id,request.state.identity_row["display_name"],"\n".join(changes)))
        return {"id":id}


@router.post("/tickets/{id}/{action}")
def append_step(id:UUID,action:str,d:StepUpdate,request:Request):
    transitions={"append":("处理中","处理中","追加操作"),"submit":("处理中","待归档","提交归档"),
                 "archive":("待归档","已归档","确认归档"),"reopen":("待归档","处理中","退回补充")}
    if action not in transitions:
        raise HTTPException(404)
    required,status,kind=transitions[action]
    with evidence_transaction(request) as (conn,written):
        t=lock_ticket(conn,id)
        check(t["status"]==required,"工单状态已变更，请刷新后重试")
        parts=selected(conn,t["node_id"],d.parts,t["parts"]) if d.parts is not None else Jsonb(t["parts"])
        conn.execute("UPDATE ops_tickets SET status=%s,parts=%s,next_step=%s,owner_name=%s WHERE id=%s",
                     (status,parts,"已归档" if action=="archive" else d.next_step or t["next_step"],d.owner_name or t["owner_name"],id))
        add_step(conn,request,written,id,kind,d,d.record_title if action=="append" else "")
        return {"id":id,"status":status}


@router.get("/tickets/{id}/files/{file_id}")
def evidence(id:UUID,file_id:UUID,request:Request):
    with request.state.pool.connection() as conn:
        one(conn.execute("SELECT 1 FROM ops_steps s JOIN ops_tickets t ON t.id=s.ticket_id AND t.space_id=s.space_id WHERE s.ticket_id=%s AND s.files @> %s AND "+VISIBLE+" LIMIT 1",(id,Jsonb([{"id":str(file_id)}]))))
    path=Path(request.state.settings.data_dir)/"operations"/str(id)/(str(file_id)+".jpg")
    if not path.is_file():
        raise HTTPException(404,"截图文件不存在")
    return FileResponse(path,media_type="image/jpeg")
