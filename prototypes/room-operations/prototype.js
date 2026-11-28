"use strict";
const $ = selector => document.querySelector(selector);
const esc = value => String(value ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const now = () => new Date().toISOString();
const stamp = iso => new Date(iso).toLocaleString("zh-CN", {hour12:false});
const sampleData = document.getElementById("walkthrough-state");
const storageKey = "department-room-ops-prototype-v1"+(sampleData?"-"+(sampleData.dataset.example||"gpu-walkthrough"):"");
const people = {tech:"魏工", manager:"吴洋"};
const legacyParts = {
  gpu:{name:"GPU", model:"HGX B200 GPU", unit:"块", good:2,bad:1,vendor:"演示维保商 A",end:"2028-06-30",note:"独立备卡"},
  psu:{name:"电源", model:"电源模块",unit:"个",good:3,bad:1,vendor:"演示维保商 B",end:"2027-12-31",note:"冗余电源"},
  disk:{name:"硬盘", model:"企业级 SSD",unit:"块",good:2,bad:0,vendor:"",end:"",note:"演示补充物料"},
  ram:{name:"内存", model:"服务器内存",unit:"条",good:0,bad:1,vendor:"",end:"",note:"演示补充物料"},
  optic:{name:"光模块",model:"400G 光模块",unit:"个",good:2,bad:0,vendor:"演示维保商 B",end:"2025-12-31",note:"400G 备件"},
  nic:{name:"网卡",model:"CX-7 400G 网卡",unit:"张",good:1,bad:0,vendor:"",end:"",note:"网络备件"}
};
function allParts(){return {...legacyParts,...materials()}}
const stages = {open:"处理中",review:"待归档",closed:"已归档"};
let role="tech", view=location.hash==="#stock"?"stock":"reports", active=null, query="", onSubmit=null;
let state;
function initial(){
  return {seq:1, revision:0, reports:[], flows:[], inventory:newInventory()};
}
try {state=JSON.parse(localStorage.getItem(storageKey)) || (sampleData?JSON.parse(sampleData.textContent):initial())} catch {state=initial()}
if(sampleData){active=state.reports[0]?.id;view="detail";document.querySelector(".environment").textContent=sampleData.dataset.example?.startsWith("optic")?"光模块示例 · 模拟数据":"历史 GPU 示例 · 模拟数据"}
function notify(s){$("#notice").textContent=s;clearTimeout(notify.timer);notify.timer=setTimeout(()=>$("#notice").textContent="",3200)}
function change(fn){
  const saved=JSON.parse(localStorage.getItem(storageKey));
  if(saved && saved.revision!==state.revision){state=saved;throw Error("另一窗口已更新，请关闭弹窗后重新打开核对。")}
  const next=JSON.parse(JSON.stringify(state));
  fn(next);next.revision++;
  try {localStorage.setItem(storageKey,JSON.stringify(next))}catch{throw Error("浏览器未能保存。请减少截图大小，或允许浏览器使用本地存储。")}
  state=next;
}
const ticket = ()=>state.reports.find(t=>t.id===active);
const manager=()=>role==="manager";
const actor=()=>people[role];
function warranty(p,asOf=now()){
  if(!p.end)return "待核实";
  return new Date(p.end+"T23:59:59").getTime()<new Date(asOf).getTime()?"已过保":"在保";
}
function stage(t){return t.status==="open" && t.requests.some(r=>!r.by)?"待确认领用":stages[t.status]}
function badge(s){return '<span class="pill '+(s==="已归档"?"done":s.includes("待")?"wait":"")+'">'+esc(s)+'</span>'}
function button(action,label,cls="",data=""){return '<button type="button" class="'+cls+'" data-action="'+action+'" data-id="'+esc(data)+'">'+label+'</button>'}
function field(label,input){return '<label class="field">'+label+input+'</label>'}
function info(text){return '<div class="note">'+text+'</div>'}
function localMinute(){
 const d=new Date();return new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,16);
}
function logEntry(type,operator,body,imgs=[],performed=null){return {type,operator,at:now(),performed,body,imgs}}
function card(label,n){return '<div class="card"><span class="muted">'+label+'</span><strong>'+n+'</strong></div>'}
function heading(title,desc,action=""){return '<div class="heading"><div><h1>'+title+'</h1><p class="muted">'+desc+'</p></div>'+action+'</div>'}
function table(cols,rows){return '<div class="tablewrap"><table><thead><tr>'+cols.map(x=>'<th>'+x+'</th>').join("")+'</tr></thead><tbody>'+rows+'</tbody></table></div>'}
function reportRows(){
 const rows=state.reports.filter(t=>(t.id+t.node+t.title+t.selected.map(x=>x.slot).join(" ")).toLowerCase().includes(query.toLowerCase())).map(t=>'<tr><td>'+button("open",esc(t.title),"link",t.id)+'<small>'+t.id+'</small></td><td>'+esc(t.node)+' · '+esc(t.selected.map(x=>x.slot).join("、")||"部件待关联")+'</td><td>'+badge(stage(t))+'</td><td>'+esc(t.next)+'</td><td>'+stamp(t.logs.at(-1).at)+'</td></tr>').join("");
 return rows?table(["报修记录","设备与部件","状态","下一步","最近更新"],rows):'<div class="empty">'+(query?"没有匹配记录。":"暂无报修记录。点击「新建报修」，选择节点和故障部件。")+'</div>';
}
function reports(){
 return heading("报修记录","按节点记录设备异常与现场处理过程。",'<div class="actions">'+(manager()?button("equipment","设备配置"):"")+button("new","＋ 新建报修","primary")+'</div>')+
 '<div class="cards">'+card("处理中",state.reports.filter(t=>t.status==="open").length)+card("待归档",state.reports.filter(t=>t.status==="review").length)+card("已归档",state.reports.filter(t=>t.status==="closed").length)+'</div>'+
 '<section class="panel"><div class="toolbar"><h2>济南机房报修</h2><div class="filters"><input id="search" aria-label="搜索报修" placeholder="搜索节点、部件或报修编号" value="'+esc(query)+'"></div></div><div id="report-rows">'+reportRows()+'</div></section>';
}
function stock(){
 return heading("库存与维保","查看现场在库数量和送修中的备件。")+
 '<div class="actions">'+button("ledger","出入库记录")+(manager()?button("add-material","新增物料")+button("receive","登记入库","primary")+button("dispatch","登记出库")+button("stocktake","登记盘点"):'<span class="environment">库存只读</span>')+'</div>'+
 '<section class="panel inventory-summary"><div class="toolbar"><h2>库存清单</h2><div class="filters"><input type="search" id="stock-search" aria-label="搜索库存名称、规格、序列号、维保方或备注" placeholder="搜索名称、规格、序列号等" value="'+esc(stockQuery)+'">'+button("clear-stock-search","清空","link")+'</div></div><p class="muted">点击在库数展开明细。</p>'+table(["名称","单位","在库数","原表备注","可用 / 故障 / 待核实","送修中","维保情况"],inventoryRows())+'</section>';

}
function logs(t){return t.logs.map((l,index)=>'<article class="log"><small>登记于 '+stamp(l.at)+'</small><h3><span class="step-no">'+String(index+1).padStart(2,"0")+'</span> '+esc(l.type)+'</h3><div class="small muted">操作人 '+esc(l.operator)+(l.performed?"　操作时间 "+esc(l.performed.replace("T"," ")):"")+'</div><p>'+esc(l.body)+'</p>'+l.imgs.map((im,i)=>'<a href="'+esc(im.src)+'" download="现场截图-'+(i+1)+'.jpg"><img alt="'+esc(im.name)+'" src="'+esc(im.src)+'"></a>').join("")+'</article>').join("")}
function selectedParts(t){
 const rows=t.selected.map(p=>'<tr><td>'+esc(p.slot)+'</td><td>'+esc(p.serial||"待补")+'</td><td>'+esc([p.vendor,p.end].filter(Boolean).join(" · ")||"待核实")+'</td></tr>').join("");
 if(!t.selected.length)return '<p class="muted">已按节点报修，部件待关联。</p>';
 return '<details class="part-details"><summary>报修部件 · '+t.selected.length+' 件</summary>'+table(["部件","编号","原件维保"],rows)+'</details>';
}
function requests(t,interactive){return t.requests.map((r,i)=>{
 const pending=interactive&&!r.by&&t.status==="open";
 const material=(t.snapshot&&!t.snapshot[r.key]?.sheet?legacyParts[r.key]:null)||allParts()[r.key];
 return '<div class="item"><b>'+esc(material.model)+' × '+r.qty+'</b><p>'+esc(r.who)+' 申请 · '+(r.by?esc(r.by)+' 已确认出库':'待吴洋确认')+'</p>'+(pending&&manager()&&materials()[r.key]?button("confirm","确认领用","primary",i):"")+(pending&&(manager()||r.who===actor())?button("withdraw","撤回申请","link",i):"")+issuedDetails(t,r,i)+'</div>';
}).join("")}
function detail(){
 const t=ticket();if(!t)return reports();
 const open=t.status==="open";
 const actions=(open?button("append","追加操作与截图","primary")+(machine(t.node)?button("link-parts","补关联部件"):"")+button("finish","提交归档"):"")+
 (manager()&&t.status==="review"?button("archive","确认归档","primary")+button("return","退回补充"):"")+button("export","导出 PDF");
 const movements=state.flows.flatMap((f,i)=>f.id===t.id&&f.ref?[button("flow-detail",esc(f.kind+" · "+(allParts()[f.key]?.model||f.key)+" × "+f.qty+(f.reversed?"（已撤销）":"")),"link",i)]:[]);
 const linked=movements.length?'<section class="panel"><h2>关联库存单据</h2>'+movements.join(" ")+'</section>':"";
 const materialTrace='<section class="panel"><h2>领用与更换去向</h2>'+(requests(t,true)||'<p class="muted">暂无领用申请。</p>')+'</section>';
 return button("list","‹ 返回报修记录","link back")+heading(esc(t.title),esc(t.id+"　·　"+t.node+"　·　"+(t.selected.length>2?t.selected.length+" 个关联部件":(t.selected.map(x=>x.slot).join("、")||"部件待关联"))),badge(stage(t)))+
 '<div class="note"><b>下一步</b>　'+esc(t.next)+'</div><div class="actions">'+actions+'</div><div class="grid"><div>'+linked+(t.requests.length?materialTrace:"")+'<section class="panel"><h2>现场记录</h2>'+logs(t)+'</section></div><aside><section class="panel">'+selectedParts(t)+'</section></aside></div>';
}
function render(){
 const openTraces=Array.from(document.querySelectorAll(".part-trace[open]"),el=>el.id);
 if(view==="equipment"&&!canConfigure())view="reports";
 document.querySelectorAll("nav button").forEach(b=>{if(b.dataset.view===(view==="detail"?"reports":view==="equipment"?"reports":view==="ledger"?"stock":view))b.setAttribute("aria-current","page");else b.removeAttribute("aria-current")});
 $("#workspace").innerHTML=view==="ledger"?movementPage():view==="equipment"?equipmentPage():view==="stock"?stock():view==="detail"?detail():reports();
 for(const id of openTraces){const trace=document.getElementById(id);if(trace)trace.open=true}
}
const inspectionStack=[];
function paintInspection(){
 const {title,body}=inspectionStack.at(-1);
 $("#inspect-title").textContent=title;$("#inspect-body").innerHTML=body;
 $("#inspect-back").hidden=inspectionStack.length<2;
 $("#inspect-back").textContent=inspectionStack.length>1?"返回"+inspectionStack.at(-2).title:"返回";
 $("#inspect").scrollTop=0;
}
function showInspection(title,body){
 const d=$("#inspect");
 if(!d.open)inspectionStack.length=0;
 inspectionStack.push({title,body});paintInspection();
 if(!d.open)d.showModal();
 $("#inspect-close").focus();
}
function inspectReport(id){
 const t=state.reports.find(t=>t.id===id);
 if(!t)return;
 const issues=t.requests.map(r=>'<p>'+esc(allParts()[r.key].model)+' × '+r.qty+' · '+esc(r.by?'已出库 · '+r.recipient:'待确认领用')+'</p>').join("");
 const checks=(state.returnChecks||[]).filter(c=>c.ticket===id);
 showInspection("报修记录",'<h3>'+esc(t.title)+'</h3><p>'+esc(t.id+" · "+t.node+" · "+stage(t))+'</p>'+selectedParts(t)+
  (issues?'<h3>备件领用</h3>'+issues:'')+'<h3>现场记录</h3>'+logs(t)+(checks.length?'<h3>返修验收</h3>'+returnSummary(checks):''));
}
$("#inspect-body").onclick=e=>{
 const b=e.target.closest("[data-action]");if(!b)return;
 if(b.dataset.action==="reverse-stock"){$("#inspect").close();reverseStock(b.dataset.id)}
 if(b.dataset.action==="open-piece-report")inspectReport(b.dataset.id.split("/")[0]);
 if(b.dataset.action==="show-return")showReturnedStock(b.dataset.id);
};
$("#inspect-back").onclick=()=>{if(inspectionStack.length>1){inspectionStack.pop();paintInspection();$("#inspect-close").focus()}};
$("#inspect-close").onclick=$("#inspect-done").onclick=()=>$("#inspect").close();
function modal(title,fields,label,save){
 $("#dialog-title").textContent=title;$("#fields").innerHTML=fields;$("#submit").textContent=label;$("#submit").disabled=false;$("#error").textContent="";onSubmit=save;$("#dialog").showModal();
}
const required=(v,msg)=>{if(!String(v??"").trim())throw Error(msg);return String(v).trim()};
const iname=(name,value="")=>'<input name="'+name+'" value="'+esc(value)+'" required maxlength="120">';
const memo=(name,placeholder)=>'<textarea name="'+name+'" maxlength="5000" required placeholder="'+placeholder+'"></textarea>';
const options=arr=>arr.map(([v,l])=>'<option value="'+esc(v)+'">'+esc(l)+'</option>').join("");
function roleLine(){return '<p class="muted small">操作人　'+actor()+'（当前账号）</p>'}
function newReport(){
 let evidence;
 modal("新建报修",field("节点",'<select name="node">'+nodeOptions("Node 2")+'</select>')+
 '<fieldset><legend>报修部件（可多选）</legend><div id="component-options"></div><small>清单尚未配全时，可不勾选部件，直接按节点报修。</small></fieldset>'+
 field("发现时间",'<input name="found" type="datetime-local" required>')+field("操作人",iname("operator",actor()))+field("异常现象",memo("body","记录哪个系统或查询结果出现了什么异常"))+pictureFields(false),"创建报修",fd=>{
 const node=fd.get("node");
 if(!machine(node))throw Error("请选择当前节点。");
 const selected=chosenComponents(node,fd.getAll("part"));
 const body=required(fd.get("body"),"请填写异常现象。"), who=required(fd.get("operator"),"请填写操作人。");
 let id;change(s=>{id="WX-"+String(s.seq++).padStart(4,"0");s.reports.unshift({id,node,selected,title:reportTitle(node,selected),status:"open",next:"现场运维追加排查过程及证据",requests:[],logs:[logEntry("新建报修",who,"发现时间　"+fd.get("found").replace("T"," ")+"\n"+body,evidence.photos())]})});active=id;view="detail";
 });
 evidence=bindPictures();
 const f=$("#form");f.elements.found.value=localMinute();
 const selectNode=()=>{$("#component-options").innerHTML=componentChoices(f.elements.node.value)};
 f.elements.node.onchange=selectNode;selectNode();
}
function editReport(expected,fn,requiresManager=false){
 change(s=>{
  const t=s.reports.find(x=>x.id===active);
  if(!t||t.status!==expected||(requiresManager&&!manager()))throw Error("当前状态或身份无法执行此操作。");
  fn(t,s);
 });
}
async function loadPicture(file){
 if(!["image/png","image/jpeg","image/webp"].includes(file.type))throw Error("截图请使用 PNG、JPEG 或 WebP。");
 if(file.size>15*1024*1024)throw Error("单张截图请小于 15 MB。");
 const url=URL.createObjectURL(file);
 try{
  const image=new Image();image.src=url;await image.decode();
  const scale=Math.min(1,1280/Math.max(image.width,image.height));
  const c=document.createElement("canvas");c.width=Math.max(1,Math.round(image.width*scale));c.height=Math.max(1,Math.round(image.height*scale));
  const ctx=c.getContext("2d");ctx.fillStyle="white";ctx.fillRect(0,0,c.width,c.height);ctx.drawImage(image,0,0,c.width,c.height);
  return {name:file.name,src:c.toDataURL("image/jpeg",0.82)};
 }finally{URL.revokeObjectURL(url)}
}
function samplePicture(t,slot){
 const c=document.createElement("canvas");c.width=720;c.height=200;const ctx=c.getContext("2d");
 ctx.fillStyle="#17324a";ctx.fillRect(0,0,720,200);ctx.fillStyle="#d6eaff";ctx.font="22px monospace";
 ["DEMO / Hardware event log",t.node+"   |   "+(slot==="全部"?t.selected.map(p=>p.slot).join(", "):slot),"Status   |   Warning","Source   |   Simulated evidence"].forEach((x,i)=>ctx.fillText(x,22,40+i*40));
 return {name:"演示告警截图.jpg",src:c.toDataURL("image/jpeg",0.85)};
}
function append(initialFiles=[]){
 const t=ticket();let evidence;
 modal("追加操作与截图",field("操作类型",'<select name="kind">'+options(["故障排查","换位测试","沟通与授权","更换部件","复测验收"].map(x=>[x,x]))+'</select>')+
 field("实际操作时间",'<input name="performed" type="datetime-local" value="'+localMinute()+'" required>')+field("实际操作人",iname("operator",actor()))+field("涉及部件",'<select name="slot">'+options([[t.selected.length?"全部":"节点",t.selected.length?"全部报修部件":"节点整体"],...t.selected.map(s=>[s.slot,s.slot])])+'</select>')+
 field("操作过程与结果",memo("body","记录建议来源、实际动作、操作前后结果或待核实事项"))+
 pictureFields(true)+field("下一步",iname("next",t.next)),"保存记录",fd=>{
 const who=required(fd.get("operator"),"请填写操作人。"), body=required(fd.get("body"),"请填写操作过程。"), next=required(fd.get("next"),"请填写下一步。");
 editReport("open",r=>{r.logs.push(logEntry(fd.get("kind"),who,"涉及部件　"+fd.get("slot")+"\n"+body,evidence.photos(),fd.get("performed")));r.next=next});
 });
 evidence=bindPictures(()=>samplePicture(t,$("#form").elements.slot.value));
 evidence.addPictures(initialFiles);
}
function pictureFields(withSample){
 return '<p class="paste-tip">截图复制后，在此窗口按 <kbd>⌘ V</kbd> 或 <kbd>Ctrl V</kbd> 即可添加。</p>'+field("现场截图",'<input id="files" type="file" multiple accept="image/png,image/jpeg,image/webp">')+
 (withSample?button("sample","使用演示截图","link"):"")+'<div id="previews"></div>';
}
function bindPictures(makeSample){
 const images=[];let pending=0;
 const show=()=>{$("#previews").innerHTML=images.map((img,i)=>'<img class="preview" src="'+esc(img.src)+'" alt="'+esc(img.name)+'">'+button("remove-img","移除第 "+(i+1)+" 张","link",i)).join("");$("#previews").querySelectorAll("button").forEach(b=>b.onclick=()=>{images.splice(Number(b.dataset.id),1);show()})};
 const input=$("#files");
 const sample=$("#fields [data-action=sample]");
 if(sample)sample.onclick=()=>{
  if(images.length+pending>=4){$("#error").textContent="每次操作最多添加 4 张截图。";return}
  images.push(makeSample());show();
 };
 async function addPictures(files){
  if(!files.length)return;
  if(images.length+pending+files.length>4){$("#error").textContent="每次操作最多添加 4 张截图。";return}
  pending+=files.length;
  $("#submit").disabled=true;$("#error").textContent="";
  try{
   const added=await Promise.all(files.map(loadPicture));
   if(input.isConnected){images.push(...added);show()}
  }catch(e){if(input.isConnected)$("#error").textContent="截图未添加。"+e.message}
  finally{pending-=files.length;if(input.isConnected)$("#submit").disabled=pending>0}
 }
 input.onchange=()=>{const files=Array.from(input.files);input.value="";addPictures(files)};
 const dialog=$("#dialog");
 dialog.onpaste=e=>{
  const files=pastedImages(e);
  if(!files.length)return;
  e.preventDefault();addPictures(files);
 };
 dialog.addEventListener("close",()=>{dialog.onpaste=null},{once:true});
 return {addPictures,photos(){if(pending)throw Error("正在处理截图，请稍候。");return images.slice()}};
}
function pastedImages(e){
 return Array.from(e.clipboardData?.items||[])
  .filter(item=>item.kind==="file"&&item.type.startsWith("image/"))
  .map(item=>item.getAsFile()).filter(Boolean);
}
function quantity(fd){
 const n=Number(fd.get("qty"));if(!Number.isSafeInteger(n)||n<1||n>9999)throw Error("数量须为 1 至 9999 的整数。");return n;
}
function materialForm(ks){
 return field("备件型号",'<select name="key">'+options(ks.map(k=>[k,allParts()[k].model+" · 已核实良品 "+balance(inventory()[k]).good+" "+allParts()[k].unit]))+'</select>')+
 field("数量",'<input type="number" name="qty" min="1" max="9999" required value="1">');
}
function withdrawRequest(index){
 modal("撤回领用申请",field("撤回原因",iname("reason")),"确认撤回",fd=>{
  const reason=required(fd.get("reason"),"请填写撤回原因。");
  editReport("open",t=>{
   const r=t.requests[index];
   if(!r||r.by||(!manager()&&r.who!==actor()))throw Error("此申请无法撤回。");
   t.logs.push(logEntry("撤回领用申请",actor(),allParts()[r.key].model+" × "+r.qty+"　"+reason));
   t.requests.splice(index,1);
   if(!t.requests.some(x=>!x.by))t.next="现场运维继续处理并补充记录";
  });
 });
}
function confirmIssue(index){
 const req=ticket().requests[index], bucket=inventory()[req.key];
 const bulk=!!bucket?.counts;
 const good=bucket?inStore(bucket).filter(u=>u.status==="good"):[];
 modal("确认领用出库",info(esc(req.who)+" 申请 "+esc(allParts()[req.key].model)+" × "+req.qty+"，用途为「"+esc(req.reason)+"」。")+
 (bulk?info("按数量确认出库"):'<fieldset><legend>选择实际出库件（'+req.qty+' 件）</legend>'+ (good.map(u=>'<label class="check"><input type="checkbox" name="unit" value="'+u.n+'">清点序号 '+u.n+' · SN '+esc(u.serial||"待核实")+'</label>').join("")||"暂无已核实良品。")+'</fieldset>')+
 field("实际领用人",iname("recipient",req.who))+roleLine(),"确认出库",fd=>{
  const recipient=required(fd.get("recipient"),"请填写实际领用人。");
  const numbers=fd.getAll("unit").map(Number);
  editReport("open",(t,s)=>{
   const r=t.requests[index];if(r.by)throw Error("此申请已处理。");
   if(bulk){
     const bucket=inventory(s)[r.key];
     if(bucket.counts.good<r.qty)throw Error("已核实可用数不足。");
     bucket.counts.good-=r.qty;r.by=actor();r.recipient=recipient;r.bulk=true;
     s.flows.unshift({key:r.key,qty:r.qty,after:balance(bucket).total,recipient,at:now(),kind:"领用出库",who:actor(),id:t.id});
     t.logs.push(logEntry("确认领用出库",actor(),allParts()[r.key].model+" × "+r.qty+" · "+recipient));
     if(!t.requests.some(x=>!x.by))t.next="现场运维记录处理结果";
     return;
   }
   if(numbers.length!==r.qty)throw Error("请按申请数量勾选实际出库件。");
   const items=inStore(inventory(s)[r.key]).filter(u=>numbers.includes(u.n)&&u.status==="good");
   if(items.length!==r.qty)throw Error("可用良品已变化，请重新核对。");
   r.by=actor();r.recipient=recipient;r.unitNumbers=numbers;
   for(const unit of items)unit.issued={ticket:t.id,at:now(),by:actor(),recipient};
   const list=items.map(u=>"#"+u.n+(u.serial?"（"+u.serial+"）":"")).join("、");
   s.flows.unshift({key:r.key,qty:r.qty,after:balance(inventory(s)[r.key]).total,recipient,numbers,at:now(),kind:"领用出库",who:actor(),id:t.id,fromSheet:true});
   t.logs.push(logEntry("确认领用出库",actor(),allParts()[r.key].model+" × "+r.qty+"　"+list+"　实际领用人 "+recipient));
   t.next=t.requests.some(x=>!x.by)?"吴洋核对其余领用申请":"现场运维记录更换和复测结果";
  },true);
 });
}
function receive(){
 if(!manager())return;
 modal("登记入库",materialSelect(Object.keys(materials()))+field("入库数量",qtyInput)+field("实物状态",'<select name="condition">'+options(Object.entries(conditionNames))+'</select>')+
 field("序列号（选填，每行一个）",'<textarea name="serials"></textarea>')+field("来源 / 入库说明",iname("note"))+roleLine(),"确认入库",fd=>{
  const key=fd.get("key"),qty=quantity(fd),note=required(fd.get("note"),"请填写来源。"),status=fd.get("condition");
  postStock(key,(bucket,s,at,by)=>{
   const entry={qty,kind:"入库登记",direction:"入库",note};
   if(bucket.counts){bucket.counts[status]+=qty;return entry}
   const serials=(fd.get("serials")||"").split(/\r?\n/).map(v=>v.trim()).filter(Boolean);
   if(serials.length>qty||new Set(serials.map(v=>v.toLowerCase())).size!==serials.length)throw Error("序列号应唯一且不能超过入库数量。");
   const pieces=[];
   for(let i=0;i<qty;i++){
     const serial=serials[i]||"";
     let u=serial&&bucket.units.find(u=>u.serial?.toLowerCase()===serial.toLowerCase());
     if(u){
       if(!u.issued||u.issued.ticket||u.issued.kind==="送修出库"||u.deleted||u.retiredCustody)throw Error("该序列号已有记录。送修件请从原件明细办理返还。");
       (u.previousIssues??=[]).push(u.issued);delete u.issued;
       (u.receipts??=[]).push({at,by,note});Object.assign(u,{status,note});
     }else{
       u={n:bucket.units.length+1,serial,status,note,received:{note,at,by}};bucket.units.push(u);
     }
     pieces.push({n:u.n,serial});
   }
   return {...entry,pieces};
  });
 });
 const f=$("#form");
 bindMaterialForm(()=>{f.elements.serials.disabled=byQuantity(materials()[f.elements.key.value]);f.elements.serials.closest("label").hidden=f.elements.serials.disabled});
}
function finish(){
 modal("提交归档",field("处理结论与复测结果",memo("result","填写最终处理结果、复测情况及依据"))+roleLine(),"提交吴洋复核",fd=>{
 const result=required(fd.get("result"),"请填写处理结论。");
 editReport("open",t=>{
 if(t.requests.some(r=>!r.by))throw Error("还有待确认的领用申请，请先由吴洋确认出库。");
 t.logs.push(logEntry("提交归档",actor(),result));t.status="review";t.next="吴洋复核处理记录与证据";
 });
 });
}
function review(archive){
 modal(archive?"确认归档":"退回补充",archive?info("归档时保留报修记录和截图。归档后可继续查看、导出。"):field("需补充的事项",memo("reason","说明需要补充的操作、截图或结果")),"确认"+(archive?"归档":"退回"),fd=>{
 editReport("review",(t,s)=>{
 if(archive){t.status="closed";t.next="处理完成，已归档";t.archivedAt=now();t.logs.push(logEntry("审核归档",actor(),"已核对报修记录与操作结果。"))}
 else{t.status="open";t.next=required(fd.get("reason"),"请填写退回原因。");t.logs.push(logEntry("退回补充",actor(),t.next))}
 },true);
 });
}
async function exportDoc(button){
 const t=ticket();
 button.disabled=true;button.textContent="正在生成…";
 try{
  const pdf=await makeRepairPdf(t,stage(t),t.snapshot||{});
  const url=URL.createObjectURL(pdf), a=document.createElement("a");
  a.href=url;a.download=t.id+"-"+stage(t)+".pdf";a.click();
  setTimeout(()=>URL.revokeObjectURL(url),60000);notify("PDF 已生成");
 }catch(e){notify("PDF 未生成："+e.message)}
 finally{button.disabled=false;button.textContent="导出 PDF"}
}
document.addEventListener("paste",e=>{
 if($("#dialog").open||$("#inspect").open||view!=="detail"||ticket()?.status!=="open")return;
 const files=pastedImages(e);
 if(files.length){e.preventDefault();append(files)}
});
$("#role").onchange=e=>{role=e.target.value;render()};
document.querySelector("nav").onclick=e=>{const b=e.target.closest("button");if(b){stockKey=null;view=b.dataset.view;render()}};
$("#workspace").onchange=e=>{
 if(e.target.id==="ledger-key"||e.target.id==="ledger-direction"){
   ledgerKey=$("#ledger-key").value;ledgerDirection=$("#ledger-direction").value;$("#ledger-rows").innerHTML=movementRows();return;
 }
 if(e.target.id==="config-node"&&canConfigure()){configNode=e.target.value;render()}};
function updateStockSearch(input){
 stockQuery=input.value;
 $(".inventory-summary tbody").innerHTML=inventoryRows();
}
$("#workspace").oninput=e=>{
 if(e.target.id==="search"){query=e.target.value;$("#report-rows").innerHTML=reportRows()}
 if(e.target.id==="stock-search"&&!e.isComposing)updateStockSearch(e.target);
};
$("#workspace").addEventListener("compositionend",e=>{if(e.target.id==="stock-search")updateStockSearch(e.target)});
$("#workspace").onclick=e=>{
 const b=e.target.closest("[data-action]");if(!b)return;
 switch(b.dataset.action){
 case "clear-stock-search":{
  const input=$("#stock-search");input.value="";updateStockSearch(input);input.focus();break;
 }
 case "add-material":addMaterial();break;
 case "units":{
  const key=b.dataset.id;
  stockKey=stockKey===key?null:key;
  render();
  $("#workspace").querySelector('[data-action="units"][data-id="'+CSS.escape(key)+'"]')?.focus({preventScroll:true});
  break;
 }
 case "open-piece-report":inspectReport(b.dataset.id.split("/")[0]);break;
 case "unit-history":showReturnedStock(b.dataset.id);break;

 case "delete-unit":deleteUnit(Number(b.dataset.id));break;
 case "check-return":checkReturn(b.dataset.id);break;
 case "show-return":showReturnedStock(b.dataset.id);break;

 case "edit-unit":editUnit(Number(b.dataset.id));break;
 case "withdraw":withdrawRequest(Number(b.dataset.id));break;
 case "equipment":if(canConfigure()){view="equipment";render()}break;
 case "stock-page":view="stock";render();break;
 case "node-template":if(canConfigure())editNodeTemplate();break;
 case "add-node":if(canConfigure())addNode();break;
 case "add-device":if(canConfigure())deviceEditor();break;
 case "edit-device":if(canConfigure())deviceEditor(b.dataset.id);break;
 case "link-parts":linkParts();break;
 case "new":newReport();break;
 case "manage-report":active=b.dataset.id;view="detail";render();break;
 case "open":if(view==="stock"||view==="ledger"){inspectReport(b.dataset.id);break}stockKey=null;active=b.dataset.id;view="detail";render();break;
 case "list":view="reports";render();break;
 case "append":append();break;
 case "ledger":ledgerKey="";ledgerDirection="";view="ledger";render();break;
 case "stocktake":stocktake();break;
 case "repair-receipt":repairReceipt(b.dataset.id);break;
 case "flow-detail":inspectFlow(Number(b.dataset.id));break;
 case "material-flows":ledgerKey=b.dataset.id;ledgerDirection="";view="ledger";render();break;
 case "dispatch":dispatchStock();break;
 case "confirm":confirmIssue(Number(b.dataset.id));break;
 case "receive":receive();break;
 case "finish":finish();break;
 case "archive":review(true);break;
 case "return":review(false);break;
 case "export":exportDoc(b);break;
 }
};
$("#form").onsubmit=e=>{e.preventDefault();try{onSubmit(new FormData(e.target));$("#dialog").close();render();notify("已保存至本机演示记录")}catch(err){$("#error").textContent=err.message}};
$("#cancel").onclick=$("#close").onclick=()=>$("#dialog").close();
window.addEventListener("storage",e=>{if(e.key===storageKey&&!$("#dialog").open){state=e.newValue?JSON.parse(e.newValue):initial();render()}});
render();
if(sampleData?.dataset.example){
  role="manager";$("#role").value=role;render();
  const trace=document.querySelector(".part-trace");
  if(trace)trace.open=true;
}

if(sampleData?.dataset.view==="ledger"){view="ledger";render()}
if(sampleData?.dataset.stockPiece){
  const ref=sampleData.dataset.stockPiece;
  view="stock";stockKey=ref.split("/")[0];render();

}

if(sampleData&&sampleData.dataset.example!=="optic-stock"){
  const link=document.createElement("a");link.href="optic-stock.html";link.textContent="查看出入库示例";
  document.querySelector(".environment").after(link);
}
