// Serialized together with thoughtClient. Keep browser-only helpers here and
// never send a native path or a browser File to the topic service.
export function thoughtMaterialControls({$,el,button,notice,scope,canEdit,refresh}) {
  const drafts=new Map();
  function safeUrl(a) {
    const value=a?.url;
    return typeof value==="string" && /^\/api\/exoskeleton\/project-room\/upload\/[a-z0-9_-]{8,64}\.[a-z0-9]{1,8}$/i.test(value) ? value : "";
  }
  function safeName(a) {
    const name=String(a?.name||"").split(/[\\/]/).pop();
    return !name || /^(?:sha-)?[0-9a-f-]{24,}(?:\.[a-z0-9]+)?$/i.test(name)
      ? a.kind==="image"?"图片":"文件" : name;
  }
  function reference(a) {
    const {id,url,name,sha256,kind,mime,size,region,versionId,index,messageId,anchorId}=a;
    return {id,url,name,sha256,kind,mime,size,region,versionId,index,messageId,anchorId};
  }
  const validIndex=n=>Number.isSafeInteger(n)&&n>=0;
  const order=(sourceIndex,index)=>validIndex(sourceIndex) ? "原消息第 "+(sourceIndex+1)+" 份附件" : "附件 "+(index+1);
  function current() {
    const key=scope();
    if(!drafts.has(key)) drafts.set(key,{items:[],pending:0});
    return drafts.get(key);
  }
  function seed(items,messageId) {
    if(drafts.has(scope()) || !Array.isArray(items)) return;
    current().items=items.map((f,index)=>({original:true,
      file:reference({...f,index:validIndex(f.index)?f.index:index,messageId:f.messageId||messageId}),checked:true}));
  }
  function chosen() {
    const active=current();
    if(active.pending) throw Error("材料正在上传，请稍等。");
    if(active.items.some(i=>i.error)) throw Error("有附件未上传。请先移除或重新添加。");
    if(active.items.some(i=>i.edit)) throw Error("请先确认或取消图片圈选。");
    return active.items.filter(i=>i.checked).map(i=>i.file);
  }
  // A border belongs to the rendered image, not to the space around it.
  function mark(pic,region) {
    pic.children[1]?.remove();
    if(!region) return;
    const {x,y,width,height}=region;
    if([x,y,width,height].every(Number.isFinite)&&x>=0&&y>=0&&width>0&&height>0&&x+width<=1.000001&&y+height<=1.000001) {
      const frame=el("span");
      const pct=value=>Math.round(1e6*value)/1e4+"%";
      frame.setAttribute("style","left:"+pct(x)+";top:"+pct(y)+";width:"+pct(width)+";height:"+pct(height));
      pic.append(frame);
    }
  }
  function picture(url,label,region,link=false) {
    const pic=el(link?"a":"span","","focusRegion"), image=el("img");
    image.alt=label;image.loading="lazy";image.src=url;pic.append(image);
    if(link) {pic.href=url;pic.target="_blank";pic.rel="noopener noreferrer";pic.title="打开原图";}
    mark(pic,region);
    return pic;
  }
  function areaEditor(row,url,label) {
    const edit=row.edit, box=el("div","","regionEditor"), pic=picture(url,label,edit.region);
    const valid=()=>canEdit()&&current().items.includes(row)&&row.edit===edit;
    const close=save=>{
      if(!valid()) return;
      if(save && ["x","y","width","height"].some(k=>edit.region?.[k]!==row.file.region?.[k])) {
        const {anchorId,region,...original}=row.file;
        row.file=edit.region?{...original,region:edit.region}:original;
      }
      delete row.edit; render();notice("");
    };
    const controls=el("div","","tr"), accept=button("",()=>close(true),"cta");
    const clear=button("清除选区",()=>{edit.region=null;show();});
    const show=()=>{
      mark(pic,edit.region);
      clear.hidden=!edit.region;
      accept.textContent=edit.region?"确认选区":"使用整张图";
      accept.disabled=!edit.region&&!row.file.region;
    };
    controls.append(accept,clear,button("取消",()=>close(false)));show();
    box.append(el("small","拖动框选重点。发送时会附上整张原图和框选位置。"),pic,controls);
    const image=pic.firstChild;
    image.draggable=false;image.loading="eager";
    image.onload=()=>{
      if(!image.naturalHeight) return;
      const limit=scope().startsWith("post:")?24:42;
      pic.style.width="min(100%, "+(limit*image.naturalWidth/image.naturalHeight)+"dvh)";
      if(valid()) box.scrollIntoView?.({block:"nearest"});
    };
    let start;
    const clamp=n=>Math.max(0,Math.min(n,1));
    const point=e=>{
      const b=image.getBoundingClientRect();
      return {x:clamp((e.clientX-b.left)/b.width),y:clamp((e.clientY-b.top)/b.height)};
    };
    pic.onpointerdown=e=>{
      if(!valid()||start||e.button!==0||e.isPrimary===false||!image.naturalWidth) return;
      e.preventDefault();pic.setPointerCapture(e.pointerId);
      start={...point(e),pointer:e.pointerId};
    };
    pic.onpointermove=pic.onpointerup=e=>{
      if(!start||e.pointerId!==start.pointer||!valid()) return;
      const end=point(e), x=Math.min(start.x,end.x), y=Math.min(start.y,end.y);
      const width=Math.abs(start.x-end.x), height=Math.abs(start.y-end.y);
      const next=width&&height?{x,y,width,height}:edit.region;
      if(e.type==="pointerup") {start=null;edit.region=next;show();}
      else mark(pic,next);
    };
    pic.onpointercancel=pic.onlostpointercapture=e=>{
      if(start?.pointer===e.pointerId) {start=null;show();}
    };
    return box;
  }
  function cover(a) {
    const url=safeUrl(a);
    if(!url) return;
    return {image:picture(url,"",a.region),label:validIndex(a.sourceIndex)?order(a.sourceIndex):"图片"};
  }
  function fileLine(a,index,options={}) {
    const row=el("div","","attachment"), url=safeUrl(a);
    const label=(a.seq?"#"+a.seq+" · ":"")+order(a.sourceIndex,index)+" · "+safeName(a);
    const name=el(url?"a":"span",label,"fill");
    if(url) {name.href=url;name.target="_blank";name.rel="noopener noreferrer";}
    if(options.check) row.append(options.check);
    if(url && a.kind==="image") {
      const img=el("img");img.alt=label;img.loading="lazy";img.src=url;
      img.title="打开原图";img.onclick=()=>name.click();
      row.append(img);
    }
    row.append(name);
    if(options.note) row.append(el("small",options.note));
    if(options.remove) row.append(options.remove);
    const v=a.region;
    const draft=options.draft;
    if(draft?.checked && url && a.kind==="image") {
      if(draft.edit) {
        const block=el("div");block.append(row,areaEditor(draft,url,label));return block;
      }
      row.append(button(v?"调整选区":"圈出重点",()=>{
        if(!canEdit()||!current().items.includes(draft)||!draft.checked) return;
        draft.edit={region:v};render();
      }));
    }
    if(!v) return row;
    const block=el("div");block.append(row);
    if(url && a.kind==="image") {
      const fold=el("details"), pic=picture(url,label+"圈选处",v,true);
      const fit=()=>{
        if(!fold.open||!fold.isConnected) return;
        pic.scrollIntoView?.({block:"nearest"});
        fold.closest("#thPlan")?.scrollIntoView?.({block:"nearest"});
      };
      fold.ontoggle=fit;pic.firstChild.onload=fit;
      fold.append(el("summary","查看原图圈选处"),pic);block.append(fold);
    } else block.append(el("small","含原图圈选位置"));
    return block;
  }
  function render() {
    const {items,pending}=current();
    const root=$(scope().startsWith("post:")?"thPostFiles":"thSourceFiles");
    root.replaceChildren();
    if(items.some(r=>r.original)) root.append(el("small","勾选要带入的原件，点文件名核对。"));
    for(const [index,row] of items.entries()) {
      if(row.original) {
        const check=el("input");check.type="checkbox";check.checked=row.checked;
        check.setAttribute("aria-label","带入"+order(row.file.index,index)+" "+safeName(row.file));
        check.onchange=()=>{
          if(!canEdit() || !current().items.includes(row)){check.checked=row.checked;return;}
          row.checked=check.checked;delete row.edit;render();refresh();
        };
        root.append(fileLine({...row.file,sourceIndex:row.file.index},index,{check,draft:row}));
      } else {
        const remove=button("移除",()=>{
          if(!canEdit() || !current().items.includes(row)) return;
          items.splice(items.indexOf(row),1);render();refresh();
        });
        root.append(fileLine(row.file,index,{note:row.error,remove,draft:row}));
      }
    }
    if(pending) root.append(el("small","正在添加 "+pending+" 份材料…"));
    if(items.length) root.append(el("small","文件名与内容会随材料共享。匿名时请留意署名。"));
  }
  async function upload(file) {
    if(!Number(file.size) || file.size>20*1024*1024)
      throw Error("附件未带入，文件为空或超过 20 MB。");
    const dataBase64=await new Promise((resolve,reject)=>{
      const reader=new FileReader();
      reader.onload=()=>resolve(String(reader.result).split(",")[1]);
      reader.onabort=reader.onerror=()=>reject(Error("未能读取所选文件。"));
      reader.readAsDataURL(file);
    });
    const res=await fetch("/api/exoskeleton/project-room/upload",{
      method:"POST",mode:"same-origin",cache:"no-store",redirect:"error",signal:AbortSignal.timeout(45000),
      headers:{"Content-Type":"application/json"},
      body:JSON.stringify({name:file.name||"截图.png",mime:file.type||"",dataBase64})});
    const result=await res.json().catch(()=>null);
    if(!res.ok || !result?.ok || !safeUrl(result.attachment))
      throw Error(result?.error || "上传未完成。");
    return reference({...result.attachment,messageId:undefined,anchorId:undefined});
  }
  async function add(files) {
    if(!files.length) return;
    if(!canEdit()) {notice("请等当前操作结束后再添加材料。");return;}
    const target=current();
    if(target.items.length+files.length>8){notice("每次最多附带 8 份材料，请减少后重新添加。");return;}
    if(files.some(file=>!Number(file.size))) {notice("附件未带入，文件为空。");return;}
    // Reserve slots in selection order across overlapping paste/drop operations.
    const rows=files.map(f=>({file:{name:f.name},checked:true,error:"上传中"}));
    target.items.push(...rows);
    target.pending+=rows.length;render();refresh();notice("");
    for(const [i,file] of files.entries()) {
      try{rows[i].file=await upload(file);rows[i].error="";}
      catch(e){rows[i].error=e.message || "上传未完成。";}
      finally{
        target.pending--;
        if(target===drafts.get(scope())) {render();refresh();}
      }
    }
  }
  function bind(box,pick) {
    pick.onclick=()=>{
      if(!canEdit()) return;
      const picker=el("input"), origin=current();picker.type="file";picker.multiple=true;
      picker.onchange=()=>{if(current()===origin) void add(Array.from(picker.files));};picker.click();
    };
    box.onpaste=e=>{
      const data=e.clipboardData, files=Array.from(data?.files||[]);
      if(!files.length) {
        for(const item of Array.from(data?.items||[])) {
          const file=item.kind==="file" && item.getAsFile?.();
          if(file) files.push(file);
        }
      }
      if(!files.length) return;
      if(!data?.getData?.("text/plain")) e.preventDefault();
      e.stopPropagation?.();void add(files);
    };
  }
  // A file dropped over the topic must never enter the room composer behind it.
  const panel=$("thoughtPanel");
  panel.ondragenter=panel.ondragover=panel.ondrop=e=>{
    const files=Array.from(e.dataTransfer?.files||[]);
    if(!files.length && !Array.from(e.dataTransfer?.types||[]).includes("Files")) return;
    e.preventDefault();e.stopPropagation?.();
    if(e.type==="drop" && files.length) {
      if($("thHome").hidden && $("thCompose").hidden) notice("本帖暂时不能添加材料。");
      else if($("thPlan").hidden===false && $("thPlan").childElementCount) notice("请先取消本次发送，再补充材料。");
      else void add(files);
    }
  };
  function list(root,attachments) {
    if(!attachments?.length) return;
    for(const [index,item] of attachments.entries()) root.append(fileLine(item,item.index??index));
  }
  function abilities(s,withImages=false) {
    if(s.existing) return "只收邀请，可回帖查原件";
    const tools=s.tools===true?"可用工具":s.tools===false?"不使用工具":"工具能力未知";
    if(!withImages) return tools;
    const images=s.images===true?"本次会附图":s.images===false?"本次只发文字":"本次能否附图尚未确认";
    return images+" · "+tools;
  }
  // The original room position is for display. Within the post, the saved
  // selection has its own index. Never link by name or trust a receipt URL.
  function original(topic,a) {
    const file=topic.posts.find(p=>p.seq===a.seq)?.attachments?.[a.index];
    const hash=a.versionId, url=safeUrl(file);
    if(!file || !validIndex(a.index) || !/^[a-f0-9]{64}$/.test(hash)
      || (file.versionId??file.sha256)!==hash || (file.sha256&&file.sha256!==hash)
      || !url.includes("/sha-"+hash.slice(0,24)+".")) return {...a,url:""};
    return {...file,...a,url};
  }
  function review(root,record,topic) {
    if(!record?.materials?.length) return;
    const details=el("details"), names={sent:"已送入",unsupported:"本次未送入",failed:"发送失败",unknown:"送达未确认"};
    const counts=[];
    for(const image of [true,false]) {
      const rows=record.materials.filter(a=>(a.kind==="image")===image), unit=image?" 张图":" 份文件";
      const sent=rows.filter(a=>a.state==="sent").length;
      const missing=rows.filter(a=>a.state==="unsupported"||a.state==="failed").length;
      const unknown=rows.length-sent-missing;
      if(sent) counts.push("已送入 "+sent+unit);
      if(missing) counts.push("未送入 "+missing+unit);
      if(unknown) counts.push(unknown+unit+"尚未确认送达");
    }
    const warn=record.materials.some(a=>a.state!=="sent");
    details.append(el("summary",counts.join(" · ")+" · 核对材料",warn?"materialNotice":""),el("small",abilities(record)));
    for(const a of record.materials) details.append(fileLine(original(topic,a),a.index??0,{note:names[a.state]||names.unknown}));
    details.append(el("small","送入材料只说明请求已提交，不能证明对方看懂了。"));
    root.append(details);
  }
  function describe(root,plan,topic,followUp,repeat,scroll) {
    const body=el("div","","materialPeek");
    const materials=plan.materials||[], images=materials.filter(a=>a.kind==="image");
    if(materials.length) {
      const files=materials.length-images.length;
      const counts=[plan.inputSeqs.length+" 条正文",images.length&&images.length+" 张图",files&&files+" 份文件"];
      root.append(el("div",counts.filter(Boolean).join(" · "),"hint"));
      if(images.some(a=>a.region)) root.append(el("div","附图时会发送整张原图和框选位置。","hint"));
    }
    if(plan.mode==="conclude") {
      root.append(el("div","先分别复核，再由"+(plan.reporterAlias||"汇报者")+"读本轮新答并汇总。"));
      root.append(el("small","期间若有其他人补充，请核对新增内容后点“只补汇总”。"));
    } else if(plan.mode==="retry_report") {
      root.append(el("div","只请"+(plan.reporterAlias||"原汇报者")+"汇总，保留已有复核意见。"));
    }
    for(const a of materials) {
      if(followUp&&plan.previousMaterials?.some(f=>f.seq===a.seq&&f.index===a.index)) continue;
      body.append(fileLine(original(topic,a),a.index??0,{note:a.status==="unsupported"||a.kind==="file"?"此格式未送入":""}));
    }
    if(followUp) {
      body.setAttribute("data-follow-up","");
      const delta=(plan.newInputSeqs||[]).map(n=>"#"+n).join("、");
      const chosen=topic.posts.some(p=>plan.newInputSeqs?.includes(p.seq)&&(p.kind==="post"||p.kind==="evidence"));
      body.append(el("div","将请原回答者重新作答，附上原题、本人旧答"+(delta?(chosen?"和这次补看的内容 ":"和新增条件 ")+delta:"")+"。"));
      const previous=plan.previousMaterials||[], repeated=materials.filter(a=>!plan.newInputSeqs.includes(a.seq));
      if(!repeated.length && (previous.length||(!plan.previousMaterials&&topic.posts.some(p=>p.attachments?.length&&!plan.newInputSeqs.includes(p.seq)))))
        body.append(el("small",previous.length?"本次不重发旧附件。需要对照时请勾选原件。":"本次不重发旧附件。"));
      const selected=a=>repeated.some(f=>a.seq===f.seq&&a.index===f.index);
      for(const a of previous) {
        const row=el("div","","repeatFile"), label=el("label"), check=el("input");
        const file=original(topic,a);
        const reason=!file.url?"未能核对这份原件":a.status==="unsupported"||a.kind==="file"?"此格式暂不支持":"";
        check.type="checkbox";check.checked=selected(a);check.disabled=!!reason;
        check.setAttribute("aria-label","也带上这份原件 · #"+a.seq+" · "+order(a.sourceIndex,a.index)+" · "+safeName(a));
        check.onchange=()=>{
          const refs=previous.filter(f=>f===a?check.checked:selected(f)).map(({seq,index})=>({seq,index}));
          if(!repeat(refs,body.scrollTop)) check.checked=selected(a);
        };
        label.append(check,el("span",reason||"也带上这份原件"));
        row.append(label,fileLine(file,a.index));body.append(row);
      }
    }
    if(topic.redlines) body.append(el("div","要求 · "+topic.redlines,"paper"));
    for(const seq of plan.inputSeqs) {
      const p=topic.posts.find(post=>post.seq===seq);
      if(!p) continue;
      body.append(el("div","#"+p.seq+" · "+p.text,"paper"));
      if(plan.includesDetail && p.detail) body.append(el("div","明细 · "+p.detail,"paper"));
    }
    for(const item of plan.pending||[]) body.append(el("div","待核实 · "+item,"paper"));
    root.append(body);
    if(scroll) body.scrollTop=scroll;
    for(const seat of plan.seats) {
      const focus=seat.perspective?" · 关注 "+seat.perspective:"";
      root.append(el("div",(seat.alias||"参与者")+" · "+abilities(seat,images.length>0)+focus,"hint"));
    }
  }
  bind($("thQuestion"),$("thAddSource"));bind($("thText"),$("thAddPost"));
  return {seed,chosen,render,list,review,describe,cover,has:()=>!!current().items.some(i=>i.checked),
    clear:key=>drafts.delete(key)};
}
