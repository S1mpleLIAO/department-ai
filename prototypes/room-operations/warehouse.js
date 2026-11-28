"use strict";

// 2026-11-18 库房物料表。空备注保持为空；故障数量仅取自明确备注。
const warehouseMaterials={
  "row3":{"model": "cx-4 25G网卡", "unit": "张", "quantity": 1, "note": ""},
  "nic":{"model": "cx-7 400G网卡", "unit": "张", "quantity": 8, "note": "排除128张寄往北京，8张皆为node5剩余"},
  "optic":{"model": "400g光模块", "unit": "个", "quantity": 2, "note": ""},
  "optic800":{"model": "800g光模块", "unit": "个", "quantity": 5, "note": "有一800g故障", "knownFaults": 1},
  "row7":{"model": "25g光模块", "unit": "个", "quantity": 14, "note": ""},
  "row8":{"model": "NGFW4000-UF安全硬件机箱", "unit": "个", "quantity": 1, "note": ""},
  "row9":{"model": "NG-95542-CSU-100（主控板）", "unit": "个", "quantity": 1, "note": ""},
  "row10":{"model": "NG-SWU-100（交换版）", "unit": "个", "quantity": 1, "note": ""},
  "row11":{"model": "TopSEC-PWR-AC（电源模块）", "unit": "个", "quantity": 1, "note": ""},
  "row12":{"model": "TopSEC-CARD-16T（接口卡）", "unit": "个", "quantity": 1, "note": ""},
  "row13":{"model": "TopSEC-CARD-16X（接口卡）", "unit": "个", "quantity": 1, "note": ""},
  "row14":{"model": "TopVPN 6000", "unit": "个", "quantity": 1, "note": ""},
  "row15":{"model": "H3C（新华三）SecPath F1000‑9305‑AI 下一代 AI 防火墙", "unit": "个", "quantity": 1, "note": ""},
  "row16":{"model": "天阔服务器1620-G30", "unit": "个", "quantity": 1, "note": ""},
  "row17":{"model": "10米多模光纤", "unit": "根", "quantity": 31, "note": ""},
  "row18":{"model": "25多模光纤", "unit": "根", "quantity": 5, "note": ""},
  "row19":{"model": "绿联10g光模块", "unit": "个", "quantity": 1, "note": ""},
  "row20":{"model": "SFP‑1000L 电口光转模块", "unit": "个", "quantity": 1, "note": ""},
  "row21":{"model": "iCONEC MPO/MTP 预端接光纤跳线", "unit": "根", "quantity": 2, "note": ""},
  "row22":{"model": "山泽SAMZHE CAT6六类千兆RJ45铜网线", "unit": "根", "quantity": 4, "note": ""},
  "row23":{"model": "aoc有源光缆", "unit": "根", "quantity": 3, "note": ""},
  "psu":{"model": "电源模块", "unit": "个", "quantity": 1, "note": "11.7收到"},
};

function materials(s=state){return {...warehouseMaterials,...s.addedMaterials}}
let stockKey=null;
let stockQuery="";
const conditionNames={unknown:"待核实",good:"良品",bad:"故障"};
function newInventory(){
  return Object.fromEntries(Object.entries(warehouseMaterials).map(([key,m])=>[key,
    byQuantity(m)?{counts:{unknown:m.quantity,good:0,bad:0},units:[]}:
    {units:Array.from({length:m.quantity},(_,i)=>({n:i+1,status:i<(m.knownFaults||0)?"bad":"unknown"}))}
  ]));
}
function byQuantity(m){return (m.mode||(m.unit==="根"?"quantity":"serial"))==="quantity"}
function inventory(s=state){
  const buckets=s.inventory??=newInventory();
  for(const [key,m] of Object.entries(materials(s))){
    const bucket=buckets[key];
    if(bucket&&byQuantity(m)&&!bucket.counts){
      bucket.counts={unknown:0,good:0,bad:0};
      for(const u of inStore(bucket))bucket.counts[u.status]++;
    }
  }
  return buckets;
}
function inStore(bucket){return bucket.units.filter(u=>!u.issued&&!u.deleted)}
function uniqueInfo(values){
  const distinct=[...new Set(values.map(x=>x||"待核实"))];
  return distinct.length>1?"逐件不同":distinct[0]||"待核实";
}
function balance(bucket,at=now()){
  if(!bucket)return null;
  if(bucket.counts){
    const {unknown,good,bad}=bucket.counts;
    return {sheet:true,unknown,good,bad,total:unknown+good+bad,vendor:"—",cover:"—"};
  }
  if(!bucket.units)return bucket;
  const units=inStore(bucket);
  const totals={sheet:true,total:units.length,good:0,bad:0,unknown:0};
  units.forEach(u=>totals[u.status]++);
  totals.vendor=uniqueInfo(units.map(u=>u.vendor));
  totals.cover=uniqueInfo(units.map(u=>u.end?(warranty(u,at)+" · "+u.end):"待核实"));
  return totals;
}
function unitToggle(key,count){
  const expanded=stockKey===key;
  return '<button type="button" class="stock-count" data-action="units" data-id="'+esc(key)+'" aria-expanded="'+expanded+'" aria-label="'+esc(allParts()[key].model)+'，在库 '+count+'，库存明细">'+count+' <span aria-hidden="true">'+(expanded?"▴":"▾")+'</span></button>';
}
function unitSource(u){
  return u.returnTicket?' '+button("open",esc(u.returnTicket),"link",u.returnTicket):"";
}
function historyToggle(key,u){
  return '<button type="button" class="link" data-action="unit-history" data-id="'+esc(key+"/"+u.n)+'" aria-haspopup="dialog">查看流转记录</button>';
}
// Older previews assigned a new counting number to a repaired piece. Follow only
// explicit repair receipts, so a manufacturer's replacement stays a separate card.
function repairedGroup(key,n){
  const group=new Set([n]);
  const links=[];
  for(const c of state.returnChecks||[]){
    if(c.key!==key||c.kind!=="原件修复"||!c.number||c.reusedUnit)continue;
    const t=state.reports.find(t=>t.id===c.ticket);
    const old=t?.requests.find(r=>r.key===key&&r.unitNumbers?.includes(c.issuedNumber))?.fitments?.find(f=>f.number===c.issuedNumber)?.oldStockNumber;
    if(old&&old!==c.number)links.push([old,c.number]);
  }
  let size;
  do{
    size=group.size;
    for(const [old,next] of links)if(group.has(old)||group.has(next)){group.add(old);group.add(next)}
  }while(group.size!==size);
  return group;
}
function unitHistory(key,u){
  const entries=[],numbers=repairedGroup(key,u.n);
  function event(title,description,t,at,by,issuedNumber,order=at,related=""){
    const link=t?'　'+button("open-piece-report",esc(t.node+" · "+t.id),"link",[t.id,key,issuedNumber].join("/")):"";
    const meta=[by,at&&stamp(at)].filter(Boolean).map(esc).join(" · ");
    entries.push({order:order||"",html:'<li><strong>'+esc(title)+'</strong>'+link+'<div>'+esc(description)+'</div>'+related+(meta?'<small>'+meta+'</small>':'')+'</li>'});
  }
  const units=inventory()[key].units.filter(x=>numbers.has(x.n));
  const first=units[0];
  const receipt=(state.returnChecks||[]).find(c=>c.key===key&&c.number===first.n&&!c.reusedUnit);
  if(receipt){
    const origin=state.reports.find(t=>t.id===receipt.ticket);
    const previous=origin?.requests.find(r=>r.key===key&&r.unitNumbers?.includes(receipt.issuedNumber))?.fitments?.find(f=>f.number===receipt.issuedNumber)?.oldStockNumber;
    const related=previous&&!numbers.has(previous)?button("show-return","查看被替换旧件流转记录","link",key+"/"+previous):"";
    event("来源报修",receipt.slot+" 拆下件 SN "+(receipt.oldSerial||"待核实")+" · "+receipt.kind,origin,null,null,receipt.issuedNumber,"",related);
    event("返还验收入库","返还 SN "+receipt.serial+" · "+receipt.place+" · "+receipt.basis,origin,receipt.at,receipt.by,receipt.issuedNumber);
  }else{
    event("库存登记",first.received?.note||first.note||"来自库房物料表，逐件入库信息待核实。",null,first.received?.at,first.received?.by);
  }
  for(const piece of units){
    for(const entry of piece.receipts||[])event("再次入库",entry.note,null,entry.at,entry.by);
    for(const issue of [...(piece.previousIssues||[]),piece.issued].filter(Boolean)){
      const t=state.reports.find(r=>r.id===(issue.ticket||issue.reportId));
      event(issue.kind||"确认领用出库","领用 / 接收人 "+issue.recipient+(issue.note?" · "+issue.note:""),t,issue.at,issue.by,piece.n);
      const fit=t?.requests.find(r=>r.key===key&&r.unitNumbers?.includes(piece.n))?.fitments?.find(f=>f.number===piece.n);
      if(fit)event("实际安装",t.node+" · "+fit.slot+" · 安装件 SN "+(fit.newSerial||"待核实"),t,fit.at,fit.operator,piece.n,fit.at||issue.at);
    }
  }
  for(const t of state.reports){
    for(const req of t.requests.filter(r=>r.key===key)){
      for(const f of (req.fitments||[]).filter(f=>numbers.has(f.oldStockNumber))){
        const checks=returnHistory(state,t.id,key,f.number);
        const order=f.at||checks[0]?.at||t.logs[0]?.at;
        event("故障拆下",t.node+" · "+f.slot+" · 拆下 SN "+(f.oldSerial||"待核实")+(f.removedPlace?" · "+f.removedPlace:""),t,f.at,f.operator,f.number,order);
        const movements=f.movements||(f.stage!=="未寄修"?[f]:[]);
        for(const m of movements)event(m.stage,m.place+(m.waybill?" · 运单 "+m.waybill:""),t,m.changedAt,m.by,f.number,m.changedAt||order);
        for(const c of checks)event(c.kind+" · "+c.result,"返还 SN "+c.serial+" · "+c.place+(c.number?" · 入库 #"+c.number:"")+" · "+c.basis,t,c.at,c.by,f.number);
      }
    }
  }
  for(const f of state.flows){
    if(!f.reversed&&f.key===key&&f.repair&&[f.repair.oldNumber,f.repair.newNumber].includes(u.n)){
      event(f.kind+(f.reversed?"（已撤销）":""),f.repair.kind+" · 原 SN "+(f.repair.oldSerial||"待核实")+" → 返还 SN "+(f.repair.serial||"待核实")+" · "+f.note,null,f.at,f.who);
    }
  }
  if(u.deleted)event(u.deleted.kind||"移出库存",u.deleted.reason,null,u.deleted.at,u.deleted.by);
  entries.sort((a,b)=>a.order.localeCompare(b.order));
  return '<section class="unit-history" aria-label="单件流转记录"><h3>清点 #'+u.n+' · SN '+esc(u.serial||"待核实")+'</h3><ol>'+entries.map(e=>e.html).join("")+'</ol></section>';
}
function inventoryRows(){
  const normalize=value=>String(value??"").normalize("NFKC").toLowerCase().replace(/\s+/g,"");
  const terms=stockQuery.trim().split(/\s+/).map(normalize).filter(Boolean);
  const buckets=inventory();
  const rows=Object.entries(materials()).map(([key,m])=>{
    const bucket=buckets[key],b=balance(bucket);
    const materialFields=[m.model,m.note].map(normalize);
    const missing=terms.filter(term=>!materialFields.some(field=>field.includes(term)));
    let hits="";
    if(missing.length){
      const pieces=bucket.units.filter(u=>missing.every(term=>[u.serial,u.vendor,u.note].some(value=>normalize(value).includes(term))));
      if(!pieces.length)return "";
      hits='<tr class="drawer-row"><td colspan="7"><section class="unit-drawer"><h3>匹配的单件</h3><ul>'+pieces.map(u=>{
        const status=u.deleted?"已移出库存":u.retiredCustody?"已换新":u.issued?(u.issued.kind||"已领用"):"在库 · "+conditionNames[u.status];
        return '<li>#'+u.n+' · SN '+esc(u.serial||"待核实")+' · '+esc(status)+(u.vendor?' · '+esc(u.vendor):'')+'　'+historyToggle(key,u)+'</li>';
      }).join("")+'</ul></section></td></tr>';
    }
    return '<tr><td><b>'+esc(m.model)+'</b></td><td>'+esc(m.unit)+'</td><td>'+unitToggle(key,b.total)+
      '</td><td>'+esc(m.note||"—")+'</td><td>'+b.good+' / '+b.bad+' / '+b.unknown+'</td><td>'+pendingRepair(bucket).length+'</td><td>'+esc(b.cover)+'</td></tr>'+hits+
      (stockKey===key?'<tr class="drawer-row"><td colspan="7">'+unitDrawer(key)+'</td></tr>':"");
  }).join("");
  return rows||'<tr><td colspan="7" class="empty" role="status">未找到匹配的库存，请更换关键词或清空搜索。</td></tr>';
}
function unitDrawer(key){
  const m=allParts()[key],bucket=inventory()[key];
  if(bucket.counts){
    const b=balance(bucket);
    return '<section class="unit-drawer"><h3>'+esc(m.model)+' · 按数量管理</h3>'+
      table(["可用","故障","待核实"],'<tr>'+[b.good,b.bad,b.unknown].map(n=>'<td>'+n+' '+esc(m.unit)+'</td>').join("")+'</tr>')+
      button("material-flows","查看出入库记录","link",key)+'</section>';
  }
  const anchor=u=>' id="unit-'+esc(key)+'-'+u.n+'" tabindex="-1"';
  const rows=inStore(bucket).map(u=>'<tr'+anchor(u)+'><td>'+u.n+'</td><td>'+esc(u.serial||"待核实")+'　'+historyToggle(key,u)+'</td><td>'+conditionNames[u.status]+'</td><td>'+esc(u.vendor||"待核实")+
    '</td><td>'+esc(u.end||"待核实")+'</td><td>'+warranty(u)+'</td><td>'+esc(u.note||"—")+unitSource(u)+'</td>'+
    (manager()?'<td>'+button("edit-unit","核实 / 编辑","link",u.n)+'　'+button("delete-unit","登记盘亏","link",u.n)+'</td>':'')+'</tr>').join("");
  const issued=bucket.units.filter(u=>u.issued&&!(u.retiredCustody&&repairedGroup(key,u.n).size>1)).map(u=>{
    const t=state.reports.find(t=>t.id===u.issued.ticket);
    const fit=t?.requests.find(r=>r.key===key&&r.unitNumbers?.includes(u.n))?.fitments?.find(f=>f.number===u.n);
    const where=u.removedTo||(fit?t.node+' · '+fit.slot:'领用 / 接收人 '+u.issued.recipient+(u.issued.note?' · '+u.issued.note:''));
    return '<li'+anchor(u)+'><b>#'+u.n+' · SN '+esc(u.serial||"待核实")+'</b><br>'+esc(u.issued.kind||'领用出库')+' · '+esc(where)+'　'+(t?button("open",esc(t.id),"link",t.id):"")+'　'+historyToggle(key,u)+(manager()&&pendingRepair(bucket).includes(u)?button("repair-receipt","返还验收入库","link",key+"/"+u.n):"")+'</li>';
  }).join("");
  const deleted=bucket.units.filter(u=>u.deleted).map(u=>'<li'+anchor(u)+'><b>#'+u.n+' · SN '+esc(u.serial||"待核实")+'</b>　'+esc(u.deleted.reason)+' · '+esc(u.deleted.by)+' '+esc(stamp(u.deleted.at))+unitSource(u)+'　'+historyToggle(key,u)+'</li>').join("");
  return '<section class="unit-drawer" aria-label="'+esc(m.model)+'逐件明细"><h3>逐件明细 · '+esc(m.model)+'</h3>'+
    (m.knownFaults&&m.quantity>1?'<p class="muted">原表只确认故障数量，具体故障件的序列号待核实。</p>':'')+
    (rows?table(["清点序号","序列号（SN）","好坏状态","维保方","维保到期","是否在保","单件备注",...(manager()?["操作"]:[])],rows):'<p class="muted">当前无在库件。</p>')+
    (issued?'<h3>出库去向</h3><ul>'+issued+'</ul>':'')+(deleted?'<h3>库存移除记录</h3><ul>'+deleted+'</ul>':'')+button("material-flows","查看出入库记录","link",key)+'</section>';
}
function editUnit(n){
  if(!manager())return;
  const key=stockKey,u=inventory()[key].units.find(x=>x.n===n&&!x.issued&&!x.deleted);
  if(!u)return;
  const optional=(name,val,type="text")=>'<input name="'+name+'" type="'+type+'" maxlength="160" value="'+esc(val)+'">';
  modal(allParts()[key].model+" · 清点序号 "+n,
    '<div class="fields">'+field("序列号（SN）",optional("serial",u.serial))+field("好坏状态",'<select name="condition">'+options(Object.entries(conditionNames))+'</select>')+
    field("维保方",optional("vendor",u.vendor))+field("维保到期",optional("end",u.end,"date"))+'</div>'+field("单件备注",optional("note",u.note)),
    "保存核实结果",fd=>{
      if(!manager())throw Error("需要库存管理权限。");
      change(s=>{
        const bucket=inventory(s)[key], item=bucket.units.find(x=>x.n===n&&!x.issued&&!x.deleted);
        if(!item)throw Error("该件已出库，请重新核对。");
        const serial=fd.get("serial").trim();
        if(serial&&bucket.units.some(x=>x.n!==n&&!x.retiredCustody&&!x.deleted&&x.serial?.toLowerCase()===serial.toLowerCase()))throw Error("该物料已有相同的序列号。");
        Object.assign(item,{serial,status:fd.get("condition"),vendor:fd.get("vendor").trim(),end:fd.get("end"),note:fd.get("note").trim(),by:actor(),at:now()});
      });
    });
  $("#form").elements.condition.value=u.status;
}
// One line of issue can cover several pieces and several slots. The stock key and
// counting number identify the issued piece even before its serial is verified.
function issuedDetails(t,r,index){
  if(!r.by||r.bulk)return "";
  if(!r.unitNumbers?.length)return '<p class="muted">旧记录未登记逐件编号，安装去向待核实。</p>';
  return r.unitNumbers.map(number=>{
    const unit=inventory()[r.key]?.units.find(u=>u.n===number);
    const fit=r.fitments?.find(f=>f.number===number);
    const ref=index+"/"+number;
    const checks=returnHistory(state,t.id,r.key,number);
    const accepted=checks.find(c=>c.number);
    const status=fit?"已安装 · "+fit.slot:"已领用 · 安装待登记";
    return '<details class="part-trace" id="trace-'+esc(t.id)+'-'+esc(r.key)+'-'+number+'"><summary>清点 #'+number+' · '+esc(status)+'</summary><dl>'+
      '<dt>领用人</dt><dd>'+esc(r.recipient||"待核实")+'</dd><dt>备件 SN</dt><dd>'+esc(fit?.newSerial||unit?.serial||"待核实")+'</dd>'+
      (fit?'<dt>安装位置</dt><dd>'+esc(t.node+" · "+fit.slot)+'</dd><dt>拆下件 SN</dt><dd>'+esc(fit.oldSerial||"待核实")+'</dd>'+
        '<dt>坏件状态</dt><dd>'+esc(accepted?(accepted.kind==="原件修复"?"原件已验收入库":"厂家已换新"):checks.length?"验收未通过":fit.stage)+'</dd><dt>当前去向</dt><dd>'+esc(accepted?(accepted.kind==="原件修复"?"返还入库 · "+accepted.place:"原件最终去向待核实"):checks.at(-1)?.place||fit.place)+'</dd>'+
        (fit.waybill?'<dt>寄修运单</dt><dd>'+esc(fit.waybill)+'</dd>':''):'')+'</dl>'+
      (unit?button("show-return","查看备件流转记录","link",r.key+"/"+number):"")+
      (checks.length?returnSummary(checks):"")+
      (manager()&&fit&&["已寄修","已返还"].includes(fit.stage)&&!accepted?button("check-return","返还验收","primary",ref):"")+
      '</details>';
  }).join("");
}
function issuedPiece(t,s,ref){
  const [index,number]=ref.split("/").map(Number);
  const req=t.requests[index], unit=inventory(s)[req?.key]?.units.find(u=>u.n===number);
  if(!req?.by||!req.unitNumbers?.includes(number)||!unit||![...(unit.previousIssues||[]),unit.issued].some(i=>i?.ticket===t.id))throw Error("请重新核对出库记录。");
  return {req,unit,fit:req.fitments?.find(f=>f.number===number)};
}
function returnHistory(s,ticketId,key,issuedNumber){
  return (s.returnChecks||[]).filter(c=>c.ticket===ticketId&&c.key===key&&c.issuedNumber===issuedNumber);
}
function returnSummary(checks){
  return checks.map(c=>'<div class="return-check"><strong>'+esc(c.kind+" · "+c.result)+'</strong><p>返还件 SN　'+esc(c.serial)+'</p><p>'+esc(c.place+" · "+c.basis)+'</p><small>'+esc(c.by+" · "+stamp(c.at))+'</small>'+
    (c.number?button("show-return","查看入库件 #"+c.number,"link",c.key+"/"+c.number):"")+'</div>').join("");
}
function showReturnedStock(ref){
  const [key,number]=ref.split("/");
  const n=Math.max(...repairedGroup(key,Number(number)));
  const u=inventory()[key]?.units.find(u=>u.n===n);
  if(u)showInspection("备件流转记录",unitHistory(key,u));
}
function checkReturn(ref){
  if(!manager())return;
  const {fit}=issuedPiece(ticket(),state,ref);
  if(!fit)return;
  const ticketId=ticket().id;
  modal("返还验收",info(esc(ticket().node+" · "+fit.slot)+"　原报修 "+esc(ticketId))+
    field("返还方式",'<select name="kind">'+options([["原件修复","原件修复"],["厂家换新","厂家换新"]])+'</select>')+
    '<div class="fields">'+field("拆下件 SN",'<input name="oldSerial" maxlength="120" placeholder="待核实" value="'+esc(fit.oldSerial)+'" '+(fit.oldSerial?'readonly':'')+'>')+
    field("返还件 SN",iname("serial",fit.oldSerial))+'</div>'+
    field("验收结果",'<select name="result" required><option value="">请选择</option>'+options([["验收通过","验收通过，登记入库"],["验收未通过","验收未通过，留待处理"]])+'</select>')+
    field("存放库位 / 地点",iname("place"))+field("验收依据或测试结果",memo("basis","例如复测结果、厂家返还单号"))+roleLine(),"保存验收结果",fd=>{
    change(s=>{
      const t=s.reports.find(t=>t.id===ticketId);
      const {req,unit,fit}=issuedPiece(t,s,ref);
      if(!manager()||!fit||!["已寄修","已返还"].includes(fit.stage)||returnHistory(s,t.id,req.key,unit.n).some(c=>c.number))throw Error("此件无法重复验收入库。");
      const oldSerial=(fit.oldSerial||fd.get("oldSerial")||"").trim(), serial=required(fd.get("serial"),"请核对返还件序列号。");
      const kind=fd.get("kind"),result=fd.get("result"),place=required(fd.get("place"),"请填写存放地点。"),basis=required(fd.get("basis"),"请填写验收依据。");
      const same=oldSerial.toLowerCase()===serial.toLowerCase();
      if(oldSerial&&(kind==="原件修复")!==same)throw Error("原件修复应与拆下件 SN 一致，厂家换新请填写新件 SN。");
      const units=inventory(s)[req.key].units;
      const at=now(), by=actor();
      const c={ticket:t.id,key:req.key,issuedNumber:unit.n,slot:fit.slot,oldSerial,serial,kind,result,place,basis,by,at};
      if(result==="验收通过"){
        if(units.some(u=>!u.deleted&&!u.retiredCustody&&u.serial?.toLowerCase()===serial.toLowerCase()&&!(kind==="原件修复"&&u.n===fit.oldStockNumber)))throw Error("该序列号已登记，请核对返还件，避免重复入库。");
        const previous=units.find(u=>u.n===fit.oldStockNumber);
        const original=t.selected.find(p=>p.slot===fit.slot);
        const warrantySource=kind==="原件修复"?(previous||original):null;
        const reuse=kind==="原件修复"&&previous;
        c.number=reuse?previous.n:units.length+1;
        const fields={status:"good",serial,note:kind+" · "+place,vendor:warrantySource?.vendor||"",end:warrantySource?.end||"",at,by};
        if(reuse){
          if(!previous.issued||previous.deleted||previous.retiredCustody)throw Error("原件当前状态与送修记录不符，请核对后再入库。");
          if(previous.serial&&previous.serial.toLowerCase()!==serial.toLowerCase())throw Error("返还序列号与库存原件不符。");
          (previous.previousIssues??=[]).push(previous.issued);
          delete previous.issued;
          delete previous.removedTo;
          Object.assign(previous,fields);
          c.reusedUnit=true;
        }else{
          units.push({n:c.number,returnTicket:t.id,...fields});
          if(previous){previous.retiredCustody=true;previous.removedTo=kind+" · 返还入库 #"+c.number}
        }
        s.flows.unshift({key:req.key,qty:1,at,kind:"返修验收入库",who:by,id:t.id,note:serial,fromSheet:true});
      }
      (s.returnChecks??=[]).push(c);
    });
  });
  const f=$("#form");
  const sync=()=>{f.elements.serial.value=f.elements.kind.value==="原件修复"?f.elements.oldSerial.value:""};
  f.elements.kind.onchange=sync;f.elements.oldSerial.oninput=()=>{if(f.elements.kind.value==="原件修复")sync()};
}
function deleteUnit(n){
  if(!manager())return;
  const key=stockKey, u=inStore(inventory()[key]).find(u=>u.n===n);
  if(!u)return;
  modal("登记盘亏",info(esc(allParts()[key].model)+" · 清点 #"+n+" · SN "+esc(u.serial||"待核实")+"。确认后在库数量减 1，盘亏记录保留在库存流水中。")+
    field("盘亏原因",iname("reason")),"确认盘亏",fd=>{
    const reason=required(fd.get("reason"),"请填写盘亏原因。");
    postStock(key,(bucket,s,at,by)=>{
      const item=inStore(bucket).find(u=>u.n===n);
      if(!item)throw Error("这件库存已变更，请重新核对。");
      item.deleted={kind:"盘亏",at,by,reason};
      return {kind:"盘亏",direction:"调整",qty:1,note:reason,pieces:[{n,serial:item.serial}]};
    });
  });
}


function addMaterial(){
  if(!manager())return;
  modal("新增物料",field("物料名称 / 规格",iname("model"))+field("单位",iname("unit"))+field("管理方式",'<select name="mode">'+options([["quantity","按数量（线材等）"],["serial","按单件（可补序列号）"]])+'</select>')+info("建档后库存为 0，实物到货后登记入库。"),"保存物料",fd=>{
    change(s=>{
      if(!manager())throw Error("需要库存管理权限。");
      const model=required(fd.get("model"),"请填写物料名称。"),unit=required(fd.get("unit"),"请填写单位。");
      if(Object.values(materials(s)).some(m=>m.model.toLowerCase()===model.toLowerCase()))throw Error("已有同名规格的物料。");
      const key="custom-"+((s.materialSeq||0)+1);
      s.materialSeq=(s.materialSeq||0)+1;
      (s.addedMaterials??={})[key]={model,unit,mode:fd.get("mode"),note:""};
      inventory(s)[key]={units:[]};
    });
  });
}

let ledgerKey="",ledgerDirection="";
function flowDirection(f){
  if(f.direction)return f.direction;
  if(f.kind.includes("入库"))return "入库";
  if(f.kind.includes("出库"))return "出库";
  return "调整";
}
function movementPage(){
  const keys=[...new Set([...Object.keys(materials()),...state.flows.map(f=>f.key)])];
  const select=(id,entries,selected)=>'<select id="'+id+'">'+entries.map(([key,label])=>'<option value="'+esc(key)+'" '+(key===selected?"selected":"")+'>'+esc(label)+'</option>').join("")+'</select>';
  return button("stock-page","‹ 返回库存","link")+heading("出入库记录","按时间查看库存变动。")+
    '<section class="panel"><div class="actions">'+field("物料",select("ledger-key",[["","全部物料"],...keys.map(k=>[k,allParts()[k]?.model||k])],ledgerKey))+
    field("类型",select("ledger-direction",[["","全部类型"],["入库","入库"],["出库","出库"],["调整","调整"],["期初","期初"]],ledgerDirection))+'</div><div id="ledger-rows">'+movementRows()+'</div></section>';
}
function pendingRepair(bucket){
  return bucket.units.filter(u=>u.issued?.kind==="送修出库"&&!u.retiredCustody);
}
function postStock(key,operation){
  if(!manager())throw Error("需要库存管理权限。");
  change(s=>{
    const bucket=inventory(s)[key],before=JSON.stringify(bucket),previous=balance(bucket).total;
    const at=now(),who=actor(),entry=operation(bucket,s,at,who);
    const after=balance(bucket).total;
    const reserved=s.reports.flatMap(t=>t.requests).filter(r=>!r.by&&r.key===key).reduce((n,r)=>n+r.qty,0);
    if(balance(bucket).good<reserved&&balance(bucket).good<balance(JSON.parse(before)).good)throw Error("良品已有领用申请，请先处理申请。");
    const ref="KC-"+(s.revision+1);
    s.flows.unshift({...entry,key,at,who,ref,after,delta:after-previous,fromSheet:true});
    (s.lastStockChange??={})[key]={ref,before,after:JSON.stringify(bucket)};
  });
}
function reverseStock(ref){
  if(!manager())return;
  modal("撤销库存单据",info(esc(ref)+" 将生成一笔反向记录。")+field("撤销原因",iname("reason")),"确认撤销",fd=>{
    const reason=required(fd.get("reason"),"请填写撤销原因。");
    change(s=>{
      const f=s.flows.find(f=>f.ref===ref),last=s.lastStockChange?.[f?.key];
      if(!manager()||!last||last.ref!==ref||last.after!==JSON.stringify(inventory(s)[f.key]))throw Error("这笔单据之后库存已有变动，请重新核对。");
      const restored=JSON.parse(last.before);
      const reserved=s.reports.flatMap(t=>t.requests).filter(r=>!r.by&&r.key===f.key).reduce((n,r)=>n+r.qty,0);
      if(balance(restored).good<reserved&&balance(restored).good<balance(inventory(s)[f.key]).good)throw Error("撤销会影响待确认领用。");
      s.inventory[f.key]=restored;delete s.lastStockChange[f.key];f.reversed=true;
      s.flows.unshift({key:f.key,ref:"KC-"+(s.revision+1),kind:"撤销"+f.kind,direction:"调整",qty:f.qty,delta:-f.delta,after:balance(restored).total,at:now(),who:actor(),note:ref+" · "+reason});
    });
  });
}
function ledgerEntries(){
  if(!state.inventory?.row17)return state.flows;
  const opening=Object.entries(warehouseMaterials).map(([key,m])=>({
    key,opening:true,at:"2026-11-18",kind:"期初登记",direction:"期初",qty:m.quantity,delta:m.quantity,after:m.quantity,
    who:"—",note:"期初依据：库房物料表"+(m.note?" · "+m.note:"")
  }));
  return state.flows.concat(opening);
}
function movementRows(){
  const rows=ledgerEntries().flatMap((f,i)=>{
    if((ledgerKey&&f.key!==ledgerKey)||(ledgerDirection&&flowDirection(f)!==ledgerDirection))return [];
    const m=allParts()[f.key],delta=f.delta??(flowDirection(f)==="出库"?-f.qty:flowDirection(f)==="入库"?f.qty:null);
    const qty=delta==null?f.qty:(delta>0?"+":"")+delta;
    return '<tr><td>'+esc(f.opening?f.at:stamp(f.at))+'</td><td>'+button("flow-detail",esc(f.kind),"link",i)+(f.reversed?"（已撤销）":"")+'</td><td>'+esc(m?.model||f.key)+'</td><td>'+esc(qty)+' '+esc(m?.unit)+'</td><td>'+esc(f.after??"未记录")+'</td><td>'+esc(f.who)+'</td><td>'+esc([f.recipient,f.note].filter(Boolean).join(" · ")||"—")+'</td></tr>';
  }).join("");
  return rows?table(["时间","业务类型","物料","变动数量","在库结存","经办人","来源 / 去向"],rows):'<p class="empty">暂无符合条件的出入库记录。</p>';
}
function inspectFlow(i){
  const f=ledgerEntries()[i];if(!f)return;
  const m=allParts()[f.key],last=state.lastStockChange?.[f.key];
  const pieces=(f.pieces||[]).map(p=>"#"+p.n+" · SN "+(p.serial||"待核实")).join("、");
  showInspection("库存单据",'<h3>'+esc(f.kind+" · "+m.model)+'</h3>'+
    table(["项目","记录"],[["单据",f.ref||(f.opening?"期初余额":"历史记录")],["数量",f.qty+" "+m.unit],["操作",f.opening?f.at:f.who+" · "+stamp(f.at)],["来源 / 去向",[f.recipient,f.note].filter(Boolean).join(" · ")],["实物",pieces],["原件 SN",f.repair?(f.repair.oldSerial||"待核实"):""],["返还件 SN",f.repair?.serial],["结存",f.after==null?"未记录":f.after+" "+m.unit]].filter(row=>row[1]).map(row=>'<tr><th>'+row[0]+'</th><td>'+esc(row[1])+'</td></tr>').join(""))+
    (f.id?button("open-piece-report",esc(f.id),"link",f.id):"")+
    (manager()&&last&&last.ref===f.ref&&last.after===JSON.stringify(inventory()[f.key])?button("reverse-stock","撤销此单据","link",f.ref):""));
}
function materialSelect(keys){
  return field("物料",'<select name="key">'+options(keys.map(k=>[k,materials()[k].model]))+'</select>');
}
function bindMaterialForm(refresh){
  const f=$("#form"),key=f.elements.key;
  if([...key.options].some(o=>o.value===stockKey))key.value=stockKey;
  key.onchange=refresh;refresh();
}
const qtyInput='<input name="qty" type="number" min="1" max="9999" step="1" value="1" required>';
function dispatchStock(){
  if(!manager())return;
  const keys=Object.keys(materials()).filter(k=>balance(inventory()[k]).total);
  if(!keys.length){notify("当前没有在库物料。");return}
  modal("登记出库",materialSelect(keys)+field("业务类型",'<select name="kind">'+options(["领用出库","送修出库","调拨出库"].map(k=>[k,k]))+'</select>')+
    '<div id="dispatch-units"></div>'+field("领用人 / 接收方",iname("recipient"))+field("用途 / 去向",iname("note"))+
    field("关联报修（选填）",'<select name="report">'+options([["","无"],...state.reports.map(t=>[t.id,t.id+" · "+t.title])])+'</select>')+roleLine(),"确认出库",fd=>{
    const key=fd.get("key"),kind=fd.get("kind"),recipient=required(fd.get("recipient"),"请填写接收方。"),note=required(fd.get("note"),"请填写用途或去向。");
    postStock(key,(bucket,s,at,by)=>{
      const id=fd.get("report"),entry={kind,direction:"出库",recipient,note,id};
      if(bucket.counts){
        const qty=quantity(fd),condition=fd.get("condition");
        if(kind==="送修出库"||!(condition in conditionNames)||(kind==="领用出库"&&condition==="bad")||qty>bucket.counts[condition])throw Error("可出库数量不足或状态不符。");
        if(kind==="领用出库"&&condition==="unknown"&&!fd.has("verified"))throw Error("请确认本次领用的实物可用。");
        bucket.counts[condition]-=qty;
        return {...entry,qty,note:note+" · "+conditionNames[condition]+(fd.has("verified")?"（领用时确认可用）":"")};
      }
      const numbers=fd.getAll("piece").map(Number),selected=inStore(bucket).filter(u=>numbers.includes(u.n));
      if(!selected.length||selected.length!==numbers.length||selected.some(u=>!dispatchAllowed(u,kind)))throw Error("请选择符合状态的实际出库件。");
      for(const u of selected)u.issued={kind,by,at,recipient,note,reportId:id};
      return {...entry,qty:selected.length,pieces:selected.map(u=>({n:u.n,serial:u.serial}))};
    });
  });
  const f=$("#form");
  const refresh=()=>{
    const bucket=inventory()[f.elements.key.value],bulk=!!bucket.counts,sel=f.elements.kind;
    sel.options[1].disabled=bulk;
    if(bulk&&sel.value==="送修出库")sel.value="领用出库";
    const eligible=bulk?Object.entries(bucket.counts).filter(([c,n])=>n>0&&(sel.value!=="领用出库"||c!=="bad")):inStore(bucket).filter(u=>dispatchAllowed(u,sel.value));
    $("#dispatch-units").innerHTML=bulk?field("从哪类库存领出",'<select name="condition">'+options(eligible.map(([c,n])=>[c,conditionNames[c]+" · "+n+" "+materials()[f.elements.key.value].unit]))+'</select>')+field("出库数量",qtyInput)+'<label id="verify-bulk"><input name="verified" type="checkbox"> 已现场确认本次领用数量可用</label>':
      '<fieldset><legend>选择出库件</legend>'+eligible.map(u=>'<label class="check"><input name="piece" type="checkbox" value="'+u.n+'">#'+u.n+' · '+conditionNames[u.status]+' · SN '+esc(u.serial||"待核实")+'</label>').join("")+'</fieldset>';
    if(!eligible.length)$("#dispatch-units").insertAdjacentHTML("beforeend",'<p class="muted">当前没有符合条件的库存，可在库存明细核实状态。</p>');
    $("#submit").disabled=!eligible.length;
    if(bulk){
      const sync=()=>{$("#verify-bulk").hidden=sel.value!=="领用出库"||f.elements.condition.value!=="unknown";f.elements.verified.checked=false};
      f.elements.condition.onchange=sync;sync();
    }
  };
  f.elements.kind.onchange=refresh;bindMaterialForm(refresh);
}
function dispatchAllowed(u,kind){return kind==="领用出库"?u.status==="good":kind==="送修出库"?u.status==="bad":true}
function repairReceipt(ref){
  if(!manager())return;
  const [key,n]=ref.split("/"),piece=pendingRepair(inventory()[key]).find(u=>u.n===Number(n));
  if(!piece)return;
  modal("返还验收入库",info(esc(materials()[key].model)+" · #"+piece.n+" · 原 SN "+esc(piece.serial||"待核实"))+
    field("返还方式",'<select name="kind">'+options(["原件修复","厂家换新"].map(k=>[k,k]))+'</select>')+
    field("返还件序列号",iname("serial",piece.serial))+field("验收依据 / 存放位置",iname("note"))+roleLine(),"验收通过并入库",fd=>{
    const serial=required(fd.get("serial"),"请填写实际序列号。"),kind=fd.get("kind"),note=required(fd.get("note"),"请填写验收依据。");
    postStock(key,(bucket,s,at,by)=>{
      const old=pendingRepair(bucket).find(u=>u.n===Number(n));
      if(!old)throw Error("该送修件已处理。");
      const same=kind==="原件修复",sn=serial.toLowerCase();
      if(old.serial&&same!==(old.serial.toLowerCase()===sn))throw Error("请核对返还方式与原件、返还件序列号。");
      if(bucket.units.some(u=>u!==old&&u.serial?.toLowerCase()===sn))throw Error("该序列号已登记。");
      const oldSerial=old.serial,id=old.issued.reportId;
      let target=old;
      if(same){
        (old.previousIssues??=[]).push(old.issued);delete old.issued;
      }else{
        old.retiredCustody=true;old.removedTo="厂家换新 · "+serial;
        target={n:bucket.units.length+1,received:{at,by,note:"厂家换新"}};bucket.units.push(target);
      }
      Object.assign(target,{serial,status:"good",note});
      return {kind:"返还验收入库",direction:"入库",qty:1,id,note:kind+" · "+note,pieces:[{n:target.n,serial}],repair:{kind,oldNumber:old.n,oldSerial,newNumber:target.n,serial}};
    });
  });
  const f=$("#form");f.elements.kind.onchange=()=>{f.elements.serial.value=f.elements.kind.value==="原件修复"?piece.serial||"":""};
}
function stocktake(){
  if(!manager())return;
  modal("登记盘点",materialSelect(Object.keys(materials()))+'<div id="count-fields"></div>'+field("盘点依据 / 差异说明",iname("note"))+roleLine(),"确认盘点",fd=>{
    const key=fd.get("key"),note=required(fd.get("note"),"请填写盘点依据。");
    postStock(key,(bucket,s,at,by)=>{
      const before=balance(bucket);
      if(bucket.counts){
        const counts={};
        for(const c of Object.keys(conditionNames)){
          const n=Number(fd.get(c));if(!Number.isSafeInteger(n)||n<0||n>99999)throw Error("实盘数量无效。");counts[c]=n;
        }
        bucket.counts=counts;
      }else{
        const lost=new Set(fd.getAll("missing").map(Number)),extra=Number(fd.get("extra"));
        if(!Number.isSafeInteger(extra)||extra<0||extra>9999)throw Error("盘盈数量无效。");
        const removed=inStore(bucket).filter(u=>lost.has(u.n));
        if(removed.length!==lost.size)throw Error("所选单件已变动。");
        removed.forEach(u=>u.deleted={at,by,kind:"盘亏",reason:note});
        for(let i=0;i<extra;i++)bucket.units.push({n:bucket.units.length+1,status:"unknown",received:{at,by,note:"盘盈 · "+note}});
      }
      const after=balance(bucket),diff=after.total-before.total;
      const statuses=Object.keys(conditionNames).map(c=>conditionNames[c]+" "+before[c]+" → "+after[c]).join("，");
      return {kind:diff>0?"盘盈":diff<0?"盘亏":"盘点核对",direction:"调整",qty:Math.abs(diff),note:note+" · "+statuses};
    });
  });
  const f=$("#form");
  bindMaterialForm(()=>{
    const bucket=inventory()[f.elements.key.value];
    $("#count-fields").innerHTML=bucket.counts?Object.entries(conditionNames).map(([c,label])=>field("实盘 · "+label,'<input name="'+c+'" type="number" min="0" max="99999" value="'+bucket.counts[c]+'" required>')).join(""):
      '<fieldset><legend>盘亏件（实物缺失时勾选）</legend>'+inStore(bucket).map(u=>'<label class="check"><input type="checkbox" name="missing" value="'+u.n+'"> #'+u.n+' · '+esc(u.serial||"SN 待核实")+'</label>').join("")+'</fieldset>'+field("盘盈件数",'<input name="extra" type="number" min="0" max="9999" value="0" required>');
  });
}
