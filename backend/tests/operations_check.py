"""Native portal/API acceptance against a disposable local PostgreSQL container."""
import base64
import os
import socket
import sys
import secrets
import subprocess
import time
from concurrent.futures import ThreadPoolExecutor
from io import BytesIO
from pathlib import Path
from tempfile import TemporaryDirectory
from uuid import uuid4

import psycopg
from psycopg.rows import dict_row
from fastapi.testclient import TestClient
from PIL import Image

ORIGIN="http://127.0.0.1:3181"


def run(*args,**kwargs):
    return subprocess.check_output(args,text=True,**kwargs).strip()


def verify(port,password,folder):
    from app.features.identity.manage import migrate
    from app.features.identity.service import HASHER
    admin=f"postgresql://postgres:{password}@127.0.0.1:{port}/ops_test"
    runtime=f"postgresql://ops_app:{password}@127.0.0.1:{port}/ops_test"
    for _ in range(60):
        try:
            conn=psycopg.connect(admin,row_factory=dict_row,connect_timeout=1)
            break
        except psycopg.OperationalError:
            time.sleep(.3)
    else:
        raise RuntimeError("Test DB not ready")
    with conn:
        migrate(conn)
        assert not conn.execute("SELECT 1 FROM permission_groups WHERE id IN ('readers','members','business-managers') AND actions ? 'operations.read'").fetchone()
        conn.execute(psycopg.sql.SQL("CREATE ROLE ops_app LOGIN PASSWORD {}").format(psycopg.sql.Literal(password)))
        conn.execute("GRANT SELECT ON ALL TABLES IN SCHEMA public TO ops_app")
        conn.execute("GRANT INSERT,UPDATE ON ops_nodes,ops_units,ops_tickets,auth_sessions TO ops_app")
        conn.execute("GRANT INSERT, UPDATE(note) ON ops_materials TO ops_app")
        conn.execute("GRANT INSERT ON ops_steps,ops_movements,audit_events TO ops_app")
        conn.execute("GRANT INSERT,UPDATE ON users TO ops_app")
        conn.execute("GRANT INSERT,DELETE ON user_space_grants TO ops_app")
        conn.execute("GRANT INSERT,DELETE ON auth_attempts TO ops_app")
        conn.execute("GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO ops_app")
        for username,group in (("worker","ops-tech"),("manager","ops-manager"),("reader","readers")):
            conn.execute("INSERT INTO users(id,username,display_name,password_hash,company_id,must_change_password) VALUES(%s,%s,%s,%s,'zkxk',false)",
                         (username,username,username,HASHER.hash(password)))
            conn.execute("INSERT INTO user_space_grants VALUES(%s,%s,'zkxk')",(username,group))
        conn.execute("INSERT INTO user_space_grants VALUES('manager','ops-manager','senyuan')")
        conn.execute("UPDATE users SET superadmin=true WHERE username='reader'")
        conn.execute("INSERT INTO users(id,username,display_name,password_hash,company_id,must_change_password) VALUES('viewer','viewer','viewer',%s,'zkxk',false)",(HASHER.hash(password),))
        conn.execute("INSERT INTO user_space_grants VALUES('viewer','readers','zkxk')")
    os.environ.update(DOCLING_BASE_URL="http://127.0.0.1:9",DEPARTMENT_ENV_FILE="/dev/null",DEPARTMENT_DATABASE_URL=runtime,DEPARTMENT_AUTH_ORIGIN=ORIGIN,
                      DEPARTMENT_DATA_DIR=folder,DEPARTMENT_SKILL_DIR=folder)
    from app.main import app
    with TestClient(app,base_url=ORIGIN) as portal:
        clients={}
        for name in ("worker","manager","reader","viewer"):
            auth=TestClient(app,base_url=ORIGIN)
            resp=auth.post("/api/auth/login",headers={"Origin":ORIGIN},json={"username":name,"password":password})
            assert resp.status_code==200,resp.text
            auth.headers.update({"Origin":ORIGIN,"X-CSRF-Token":resp.json()["csrfToken"],"X-Department-Space":"zkxk"})
            clients[name]=auth
        def call(method,path,data=None,status=200,user="manager",space="zkxk"):
            resp=clients[user].request(method,"/api/operations/"+path,json=data,headers={"X-Department-Space":space})
            assert resp.status_code==status,(method,path,resp.status_code,resp.text[:450])
            return resp.json() if resp.headers.get("content-type","").startswith("application/json") else resp.content
        call("GET","nodes",user="viewer",status=403)
        from identity_server import database_check
        from app.core.config import get_settings
        assert database_check(get_settings())["migrations"]==7
        new_user=clients["reader"].post("/api/admin/users",json={"username":"contractor","displayName":"现场人员","companyId":"zkxk","password":password,"operationsOnly":True})
        assert new_user.status_code==201,new_user.text
        person=new_user.json()
        def assigned():
            with psycopg.connect(admin,row_factory=dict_row) as db:
                return [(r["space_id"],r["group_id"]) for r in db.execute("SELECT * FROM user_space_grants WHERE user_id=%s",(person["id"],))]
        assert assigned()==[("zkxk","ops-tech")]
        transfer=clients["reader"].put("/api/admin/users/"+person["id"],json={"displayName":"现场人员","companyId":"senyuan","active":True,"revision":person["revision"]})
        assert transfer.status_code==200,transfer.text
        assert assigned()==[("senyuan","ops-tech")]
        roster=call("GET","nodes",user="worker")
        assert len(roster)==15 and not any(n["name"]=="Node 5" for n in roster)
        node=next(n for n in roster if n["name"]=="Node 2")
        assert len([p for p in node["parts"] if "单口 400G" in p])==8
        assert not call("GET","nodes",space="senyuan")
        call("POST","materials",{},user="worker",status=403)
        out=BytesIO()
        Image.new("RGB",(32,24)).save(out,"PNG")
        step={"body":"现场检查","operator":"魏工","performed":"2026-11-20T15:00:00+08:00"}
        t=call("POST","tickets",{**step,"title":"光模块异常","node_id":node["id"],"owner_name":"吴洋","next_step":"核实故障"},201,user="worker")["id"]
        call("POST",f"tickets/{t}/append",{**step,"record_title":"换位及复测","parts":node["parts"][:2],"images":[{"name":"复测","data":base64.b64encode(out.getvalue()).decode()}]},user="worker")
        saved=call("GET","tickets/"+t)
        photos=[{"name":f"图片{i}","data":base64.b64encode(out.getvalue()).decode()} for i in range(12)]
        bulk=call("POST","tickets",{**step,"title":"批量截图","node_id":node["id"],"owner_name":"张工","next_step":"复测","images":photos},201,user="worker")["id"]
        refs=call("POST","evidence/report",photos[:6],user="worker")+call("POST","evidence/report",photos[6:],user="worker")
        call("POST","evidence/review",photos,user="worker",status=403)
        call("POST",f"tickets/{bulk}/append",{**step,"images":refs},status=422)
        call("POST",f"tickets/{bulk}/append",{**step,"images":refs},user="worker")
        call("POST",f"tickets/{bulk}/append",{**step,"images":refs},user="worker",status=422)
        steps=call("GET","tickets/"+bulk)["steps"]
        assert len(steps)==2
        for item in steps:
            assert [f["name"] for f in item["files"]]==[p["name"] for p in photos]
            for photo in item["files"]:
                assert call("GET",f"tickets/{bulk}/files/{photo['id']}")[:2]==bytes.fromhex("ffd8")
        print("PASS: 12 inline + 12 staged images, order, access and duplicate protection")
        assert saved["steps"][1]["record_title"]=="换位及复测" and not saved["steps"][0]["record_title"]
        assert len(saved["parts"])==2 and len(saved["steps"])==2
        image=f'tickets/{t}/files/{saved["steps"][1]["files"][0]["id"]}'
        assert call("GET",image)[:2]==b"\xff\xd8"
        call("GET",image,space="senyuan",status=404)
        change={"title":"复测记录","owner_name":"吴洋","next_step":"核实故障","last_step":saved["steps"][-1]["id"]}
        call("PUT",f"tickets/{t}",change,user="worker")
        call("PUT",f"tickets/{t}",change,user="worker",status=409)
        latest=call("GET","tickets/"+t)
        assert latest["title"]=="复测记录" and "光模块异常 → 复测记录" in latest["steps"][-1]["body"]
        call("POST",f"tickets/{t}/submit",step,user="worker")
        call("POST",f"tickets/{t}/archive",step,user="worker",status=403)
        call("POST",f"tickets/{t}/archive",step)
        call("POST",f"tickets/{t}/append",step,user="worker",status=409)
        final=call("GET","tickets/"+t)
        change.update(title="光模块异常",next_step=final["next_step"],last_step=final["steps"][-1]["id"])
        call("PUT",f"tickets/{t}",change,user="worker",status=403)
        call("PUT",f"tickets/{t}",change)
        assert call("GET","tickets/"+t)["status"]=="已归档"

        cable=call("POST","materials",{"name":"光纤","measure":"根","tracked":False},201)["id"]
        optic=call("POST","materials",{"name":"800G 光模块","measure":"个","tracked":True},201)["id"]
        def data(material,kind,**extra):
            return {"id":str(uuid4()),"material_id":material,"kind":kind,"qty":1,"note":"测试记录",**extra}
        def post(kind,**extra):
            return call("POST","movements",data(optic,kind,**extra),201)
        call("POST","movements",data(cable,"期初",qty=3),201)
        issue=data(cable,"领用",qty=2,recipient="魏工")
        assert call("POST","movements",issue,201)["balance_after"]==1
        assert call("POST","movements",issue,201)["balance_after"]==1
        call("POST","movements",{**issue,"qty":1},409)
        def compete(_):
            return clients["manager"].post("/api/operations/movements",json=data(cable,"领用",recipient="魏工")).status_code
        with ThreadPoolExecutor(2) as threads:
            assert sorted(threads.map(compete,range(2)))==[201,409]
        original=post("故障交回",serial="SN-OLD")
        sent=post("送修",unit_id=original["unit_id"],recipient="厂家",ticket_id=t)
        returned=post("厂家换新",original_id=sent["id"],serial="SN-NEW")
        assert returned["balance_after"]==1 and returned["ticket_id"]==t
        call("POST","movements",data(optic,"厂家换新",original_id=sent["id"],serial="EXTRA"),409)
        new=returned["returned_unit_id"]
        post("领用",unit_id=new,condition="可用",recipient="魏工")
        post("故障交回",unit_id=new)
        again=post("送修",unit_id=new,recipient="厂家")
        fixed=post("原件修回",original_id=again["id"],serial="SN-NEW")
        assert fixed["unit_id"]==new and fixed["balance_after"]==1
        assert len(call("GET",f"materials/{optic}/units")["items"])==2
        trace=call("GET","movements?unit="+new)["items"]
        assert any(f["ticket_id"]==t for f in trace)
        assert call("GET","materials?q=sn-new")["items"][0]["good"]==1
        assert not call("GET","materials?q=sn-new",space="senyuan")["items"]
        call("POST","movements",data(optic,"入库"),space="senyuan",status=404)
        assert post("冲销",original_id=fixed["id"])["balance_after"]==0
        assert post("原件修回",original_id=again["id"])["balance_after"]==1
        correction=post("入库",serial="FIX-1",condition="故障")
        post("冲销",original_id=correction["id"])
        assert post("入库",serial="FIX-1",condition="可用")["unit_id"]==correction["unit_id"]
        unlabeled=post("入库")["unit_id"]
        unit=next(u for u in call("GET",f"materials/{optic}/units")["items"] if u["id"]==unlabeled)
        before=call("GET","materials?q=800G")["items"][0]
        info={"revision":unit["revision"],"serial":"LATE-SN-1","vendor":"测试维保方"}
        call("PUT","units/"+unlabeled,info,user="worker",status=403)
        saved_unit=call("PUT","units/"+unlabeled,info)
        assert saved_unit["id"]==unlabeled
        after=call("GET","materials?q=late-sn-1")["items"][0]
        assert after==before
        call("PUT","units/"+unlabeled,{**info,"serial":"OTHER","revision":saved_unit["revision"]},status=409)
        empty_receipt=data(optic,"入库")
        del empty_receipt["note"]
        assert call("POST","movements",empty_receipt,201)["note"]==""
        assert call("POST","movements",empty_receipt,201)["destination"]=="可用"
        call("POST","movements",data(cable,"盘盈",qty=2,condition="可用",expected_count=4,note=""),409)
        batch_material=call("POST","materials",{"name":"25G 光模块","measure":"个","tracked":True},201)["id"]
        receipt=data(batch_material,"入库",qty=4,serials=["SN-01","SN-02"],note="",condition="可用")
        call("POST","movements",receipt,user="worker",status=403)
        call("POST","movements",receipt,space="senyuan",status=404)
        saved=call("POST","movements",receipt,201)
        assert saved["balance_after"]==4 and call("POST","movements",receipt,201)==saved
        call("POST","movements",{**receipt,"qty":5},409)
        call("POST","movements",data(batch_material,"入库",qty=2,serials=["SN-X","sn-x"]),422)
        call("POST","movements",data(batch_material,"入库",qty=1,serials=["SN-X","SN-Y"]),422)
        call("POST","movements",data(batch_material,"入库",qty=2,serials=["NEW","sn-01"]),409)
        units=call("GET",f"materials/{batch_material}/units")["items"]
        assert sorted(u["serial"] for u in units)==["","","SN-01","SN-02"]
        missing=next(u for u in units if not u["serial"])
        call("PUT","units/"+missing["id"],{"serial":"SN-LATER","revision":missing["revision"]})
        assert call("GET","materials?q=SN-LATER")["items"][0]["good"]==4
        assert len(call("GET","movements?material="+batch_material)["items"])==4
        path="tickets/"+t
        target=path+"?last_step="+call("GET",path)["steps"][-1]["id"]
        call("DELETE",target,user="worker",status=403)
        call("DELETE",target,space="senyuan",status=404)
        call("DELETE",path+"?last_step="+call("GET",path)["steps"][0]["id"],status=409)
        log=call("GET","movements?ticket="+t)
        assert log["items"]
        assert call("DELETE",target)["deleted"]
        assert call("GET","movements?ticket="+t)==log
        assert all(item["id"]!=t for item in call("GET","tickets")["items"])
        for url in (path,image):
            call("GET",url,status=404)
        call("DELETE",target,status=404)
        call("PUT",path,change,status=404)
        call("POST",path+"/append",step,status=404)
        call("POST","movements",data(cable,"入库",ticket_id=t),404)
        print("PASS: scoped soft deletion, stale writes, evidence, stock history")
        assert portal.get("/health").status_code==200
        if "--browser" in sys.argv:
            browser_check(password)
        print("PASS: 6-table migration, company scope, grants, tickets, attachments, archive, bulk/serial stock, retries, concurrent issues, repairs, reversal and search.")


def browser_check(password):
    # Keep the real HTTP listener private, with the same disposable fixtures.
    with socket.socket() as listener:
        listener.bind(("127.0.0.1",0))
        port=listener.getsockname()[1]
        listener.listen()
        origin=f"http://127.0.0.1:{port}"
        env={**os.environ,"DEPARTMENT_AUTH_ORIGIN":origin}
        server=subprocess.Popen([sys.executable,"-m","uvicorn","app.main:app","--fd",str(listener.fileno()),"--log-level","error"],
                                env=env,pass_fds=(listener.fileno(),))
        try:
            import httpx
            for _ in range(50):
                try:
                    if httpx.get(origin+"/health",timeout=1,trust_env=False).status_code==200:
                        break
                except httpx.HTTPError:
                    time.sleep(.2)
            subprocess.run(["node",str(Path(__file__).with_name("operations_browser.cjs"))],check=True,
                           env={**env,"OPS_TEST_PASSWORD":password})
        finally:
            server.terminate()
            server.wait(timeout=10)


if __name__=="__main__":
    container="ops-check-"+uuid4().hex[:12]
    password=secrets.token_urlsafe(24)
    run("docker","run","-d","--rm","--pull=never","--name",container,"--tmpfs","/var/lib/postgresql/data",
        "-p","127.0.0.1::5432","-e","POSTGRES_PASSWORD","-e","POSTGRES_DB=ops_test","pgvector/pgvector:0.8.6-pg17-bookworm",
        env={**os.environ,"POSTGRES_PASSWORD":password})
    try:
        port=run("docker","port",container,"5432/tcp").rsplit(":",1)[1]
        with TemporaryDirectory() as folder:
            verify(port,password,folder)
    finally:
        run("docker","stop","-t","1",container)
