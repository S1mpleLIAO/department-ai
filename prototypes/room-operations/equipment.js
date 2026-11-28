"use strict";

// One template for the Jinan B200 servers. Counts describe installed positions,
// not warehouse quantities. Position numbers are logical until checked on site.
const b200Hardware=[
  {code:"chassis",type:"机箱",label:"机箱",model:"10U X14 HGX 8GPU Rear I/O · X14DBG-DAP / CSE-GP1001TS",count:1},
  {code:"base",type:"GPU 底板",label:"GPU 底板",model:"NVIDIA Umbriel HGX B200 8-GPU Baseboard",count:1},
  {code:"gpu",type:"GPU",label:"GPU",model:"NVIDIA B200 · 180GB HBM3e",count:8,noMaterial:true},
  {code:"cpu",type:"CPU",label:"CPU",model:"6960P · 72 核 · 2.7 GHz",count:2},
  {code:"ram",type:"内存",label:"内存",model:"128GB DDR5-6400 2Rx4 ECC RDIMM",count:24},
  {code:"u2",type:"U.2 硬盘",label:"U.2 SSD",model:"Samsung PM9A3 3.8TB NVMe PCIe 4.0 ×4",count:8},
  {code:"m2",type:"M.2 硬盘",label:"M.2 SSD",model:"Samsung PM9A3 960GB NVMe M.2 22110",count:2},
  {code:"cx7",type:"计算网卡",label:"CX7",model:"ConnectX-7 · 单口 400G",count:8},
  {code:"dpu",type:"DPU",label:"DPU",model:"BlueField-3 BF3220 · 双口 200GbE",count:1},
  {code:"tpm",type:"安全模块",label:"TPM",model:"AOM-TPM-9672V · TPM 2.0 SPI",count:1},
  {code:"shroud",type:"导风罩",label:"导风罩",model:"Mylar 8U/10U Low Profile BF3",count:1},
  {code:"bracket",type:"挡板",label:"挡板",model:"全高空挡板 · 4×4 通风孔",count:1},
  {code:"cable",type:"线缆",label:"供电线缆",model:"MicroHi 2×4F 至 PCIe 2×4 · 60cm",count:1}
];
const b200Services="整机有限保修清单列有 3 年人工、3 年部件和 1 年 CRS；BlueField 支持服务 3 年。具体起止日及受理范围待核实。";
function nodeTemplate(s=state){
  return b200Hardware.map(spec=>{
    const override=s.nodeDefaults?.[spec.code];
    if(!override)return spec;
    return {...spec,...override,key:override.model===spec.model?spec.key:""};
  });
}
function templateParts(name,specs=b200Hardware){
  return specs.flatMap(spec=>Array.from({length:spec.count},(_,index)=>{
    const n=index+1;
    let id=name+"/"+spec.code+"/"+n;
    // Keep identities already used by saved prototype reports.
    if(name==="Node 2" && spec.code==="gpu" && n<=4)id="DEMO-2-GPU"+n;
    if(name==="Node 5" && spec.code==="u2" && n===1)id="DEMO-5-DISK1";
    return {id,type:spec.type,slot:spec.label+(spec.count>1||["gpu","cpu","ram","u2","m2","cx7"].includes(spec.code)?" "+n:""),model:spec.model,
      serial:"",key:spec.key||"",noMaterial:!!spec.noMaterial,vendor:"",end:""};
  }));
}
function addMissingDefaults(node){
  const byId=new Map(node.installed.map(p=>[p.id,p]));
  const occupied=new Set(node.installed.map(p=>p.slot.trim().toLowerCase()));
  for(const part of templateParts(node.name)){
    const old=byId.get(part.id);
    if(old){
      if(old.serial===old.id && old.id.startsWith("DEMO-"))old.serial="";
      if(old.id==="DEMO-5-DISK1" && old.slot==="硬盘 1" && old.model==="企业级 SSD"){
        old.slot=part.slot;old.type=part.type;old.model=part.model;old.key="";
      }
      if(old.model==="HGX B200 GPU" && part.type==="GPU")old.model=part.model;
    }else if(!occupied.has(part.slot.toLowerCase())){
      node.installed.push(part);
    }
  }
}
const canConfigure = ()=>role==="manager";
let configNode="Node 2";
const jinanNumbers=[1,2,3,4,6,7,8,9,10,11,12,13,14,15,16];
function nodeKey(name){return name.trim().toLowerCase().replace(/^node\s*0*(\d+)$/, "node$1")}
function devices(s=state){
  const list=s.devices??=[];
  if(s.jinanRosterVersion!==1){
    const roster=new Set(jinanNumbers.map(n=>"node"+n));
    for(const node of list)node.historyOnly=!roster.has(nodeKey(node.name));
    for(const number of jinanNumbers){
      const name="Node "+number;
      let node=list.find(n=>nodeKey(n.name)===nodeKey(name));
      if(!node){
        node={name,installed:templateParts(name)};
        list.push(node);
      }else if(s.b200TemplateVersion!==1){
        addMissingDefaults(node);
      }
    }
    s.b200TemplateVersion=1;
    s.jinanRosterVersion=1;
  }
  return list.filter(n=>!n.historyOnly).sort((a,b)=>a.name.localeCompare(b.name,"en",{numeric:true}));
}
function machine(name,s=state){return devices(s).find(n=>n.name===name)}
function nodeOptions(name){
  return devices().map(n=>'<option value="'+esc(n.name)+'" '+(n.name===name?'selected':'')+'>'+esc(n.name)+'</option>').join("");
}
function equipmentPage(){
  const node=machine(configNode)||devices()[0];
  configNode=node.name;
  const groups=groupInstalled(node.installed);
  const lists=Array.from(groups,([type,items])=>{
    const rows=items.map(p=>'<tr><td><b>'+esc(p.slot)+'</b></td><td>'+esc(p.model||"待补")+'</td><td>'+esc(p.serial||"待补")+'</td><td>'+(p.retired?"已移出":"在机")+'</td><td>'+button("edit-device","编辑","link",p.id)+'</td></tr>').join("");
    return '<details class="part-details item"><summary>'+esc(type)+' · '+items.filter(p=>!p.retired).length+' 件在机　<small>'+esc(items[0].model||"型号待补")+'</small></summary>'+table(["位置","型号","序列号","状态","操作"],rows)+'</details>';
  }).join("");
  return button("list","‹ 返回报修记录","link")+heading("设备配置","按节点维护在机部件。")+
    '<section class="panel"><div class="toolbar">'+field("节点",'<select id="config-node">'+nodeOptions(node.name)+'</select>')+
    '<div class="actions">'+button("node-template","新节点模板")+button("add-node","新增节点")+button("add-device","＋ 添加部件","primary")+'</div></div>'+
    '<h2>'+esc(node.name)+' · HGX B200</h2>'+lists+
    '<details class="item"><summary>维保与支持条款</summary><p>'+esc(b200Services)+'</p></details></section>';
}
function groupInstalled(items){
  const groups=new Map();
  for(const p of items){
    if(!groups.has(p.type))groups.set(p.type,[]);
    groups.get(p.type).push(p);
  }
  return groups;
}
function configure(fn){
  if(!canConfigure())throw Error("当前身份没有设备配置权限。");
  change(s=>{devices(s);fn(s)});
}
function editNodeTemplate(){
  const rows=nodeTemplate().map(spec=>{
    const model='<input aria-label="'+esc(spec.type)+'默认型号" name="model-'+spec.code+'" maxlength="160" required value="'+esc(spec.model)+'">';
    const count='<input aria-label="'+esc(spec.type)+'默认数量" name="count-'+spec.code+'" type="number" min="0" max="256" step="1" required value="'+spec.count+'">';
    return '<tr><td>'+esc(spec.type)+'</td><td>'+model+'</td><td>'+count+'</td></tr>';
  }).join("");
  modal("新节点模板 · 济南 B200",info("保存后用于以后新增的节点。已登记节点可在各自档案中调整。")+table(["类型","默认型号","每台数量"],rows),"保存模板",fd=>{
    const defaults={};
    for(const spec of b200Hardware){
      const model=required(fd.get("model-"+spec.code),"请填写默认型号。");
      const count=Number(fd.get("count-"+spec.code));
      if(!Number.isInteger(count)||count<0||count>256)throw Error("每台数量应为 0 到 256 的整数。");
      if(count!==spec.count||model!==spec.model)defaults[spec.code]={model,count};
    }
    configure(s=>{s.nodeDefaults=defaults});
  });
}
function addNode(){
  modal("新增节点",field("节点名称",iname("name"))+info("将按当前济南 B200 模板载入 "+nodeTemplate().reduce((sum,p)=>sum+p.count,0)+" 个硬件位置。保存后可逐件调整。"),"保存节点",fd=>{
    const name=required(fd.get("name"),"请填写节点名称。");
    configure(s=>{
      const existing=s.devices.find(n=>nodeKey(n.name)===nodeKey(name));
      if(existing){
        if(!existing.historyOnly)throw Error("已有同名节点。");
        existing.historyOnly=false;
        configNode=existing.name;
      }else{
        s.devices.push({name,installed:templateParts(name,nodeTemplate(s))});
        configNode=name;
      }
    });
  });
}
function deviceEditor(id){
  const node=machine(configNode), existing=node.installed.find(p=>p.id===id);
  const p=existing||{};
  const optional=(name,value="",type="text")=>'<input type="'+type+'" name="'+name+'" maxlength="120" value="'+esc(value)+'">';
  modal((existing?"编辑部件":"添加部件")+" · "+node.name,
    '<div class="fields">'+field("硬件类型",'<input name="type" list="types" required maxlength="60" value="'+esc(p.type)+'" placeholder="例如 GPU"><datalist id="types">'+[...new Set([...b200Hardware.map(x=>x.type),...Object.values(legacyParts).map(x=>x.name)])].map(type=>'<option>'+esc(type)+'</option>').join("")+'</datalist>')+
    field("位置 / 槽位",iname("slot",p.slot))+field("型号（可后补）",optional("model",p.model))+field("序列号（可后补）",optional("serial",p.serial))+
    field("原件维保方",optional("vendor",p.vendor))+field("原件维保到期",optional("end",p.end,"date"))+'</div>'+
    (existing?field("安装状态",'<select name="placement">'+options([["installed","在机"],["retired","已移出"]])+'</select>'):""),"保存部件",fd=>{
    const type=required(fd.get("type"),"请填写硬件类型。"),slot=required(fd.get("slot"),"请填写位置。");
    const retired=fd.get("placement")==="retired";
    configure(s=>{
      const list=machine(node.name,s).installed;
      if(!retired && list.some(x=>x.id!==id && !x.retired && x.slot.toLowerCase()===slot.toLowerCase()))throw Error("这个位置已有在机部件。");
      const item={...existing,id,type,slot,retired,serial:fd.get("serial").trim(),model:fd.get("model").trim(),vendor:fd.get("vendor").trim(),end:fd.get("end")};
      if(existing){const index=list.findIndex(x=>x.id===id);if(index<0)throw Error("部件已变更，请重新打开。");list[index]=item;
      }
      else{s.deviceSeq=(s.deviceSeq||0)+1;item.id="part-"+s.deviceSeq;list.push(item)}
    });
  });
  if(existing)$("#form").elements.placement.value=p.retired?"retired":"installed";
}
function componentChoices(node,selected=[]){
  const installed=machine(node)?.installed.filter(p=>!p.retired)||[];
  if(!installed.length)return '<p class="note">这个节点尚未配置在机部件。</p>';
  return Array.from(groupInstalled(installed),([type,items])=>'<details class="choice-group" '+((type==="光模块"||type==="GPU")?"open":"")+'><summary>'+esc(type)+' · '+items.length+' 件</summary><div>'+items.map(p=>{
    const linked=selected.some(old=>(old.id||old.serial)===p.id);
    return '<label class="check"><input type="checkbox" name="part" value="'+esc(p.id)+'" '+(linked?'disabled checked':'')+'>'+esc(p.slot)+(linked?'（已关联）':'')+'</label>';
  }).join("")+'</div></details>').join("");
}
function chosenComponents(node,ids,s=state){
  const installed=machine(node,s)?.installed||[];
  return ids.map(id=>{
    const p=installed.find(x=>x.id===id && !x.retired);
    if(!p)throw Error("该部件已不在此节点，请重新选择。");
    return {...p};
  });
}
function reportTitle(node,selected){
  if(!selected.length)return node+" · 节点报修";
  return node+" · "+selected[0].slot+(selected.length>1?" 等 "+selected.length+" 个部件":"")+" 异常";
}
function linkParts(){
  const t=ticket();
  modal("补关联报修部件 · "+t.node,
    '<fieldset><legend>选择已核实的在机部件</legend>'+componentChoices(t.node,t.selected)+'</fieldset>',"保存关联",fd=>{
    const ids=fd.getAll("part");
    if(!ids.length)throw Error("请选择需要补关联的部件。");
    editReport("open",(r,s)=>{
      const extra=chosenComponents(r.node,ids,s);
      if(extra.some(p=>r.selected.some(old=>(old.id||old.serial)===p.id)))throw Error("部件已关联。");
      r.selected.push(...extra);
      r.title=reportTitle(r.node,r.selected);
      r.logs.push(logEntry("补关联报修部件",actor(),r.node+" · "+extra.map(p=>p.slot).join("、")));
    });
  });
}
