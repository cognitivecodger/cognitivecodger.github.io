/* Garage controls use the same component catalogue as the driving simulation. */
(function(){
  'use strict';
  const KEY='trackshift.garage.v1';
  const PARTS={Engine:['engine','ENGINES'],Tyres:['tyres','TYRES'],Drivetrain:['drivetrain','DRIVETRAINS'],Suspension:['suspension','SUSPENSIONS'],Steering:['steering','STEERINGS'],Assist:['assist','STEERING_ASSISTS']};
  const COLOURS={Black:0x161a22,Charcoal:0x414957,Silver:0xa6afb8,White:0xdce7ec,Cream:0xfff0ca,Sand:0xcdad79,
    Maroon:0x791c36,Red:0xe64d42,Orange:0xec963f,Bronze:0x9d5b37,Gold:0xcf9b2d,Yellow:0xffdc46,
    Olive:0x627239,Green:0x32b879,Lime:0xa8d94d,Mint:0x91eab5,Teal:0x177f83,Cyan:0x31d8eb,
    Sky:0x85bdff,Blue:0x278ef6,Navy:0x20316e,Purple:0xa35ced,Lavender:0xc6a9f5,Pink:0xea79b7};
  const hexColour=colour=>'#'+colour.toString(16).padStart(6,'0');
  // Retain custom IDs through loading failures and let older setups use the catalogue default.
  const savedBody=value=>TrackCarBodies.isBodyId(value)?value:null;
  function create(host){
    const $=id=>document.getElementById(id),catalog=window.TrackVehicle;
    let records=[],draft={...host.build().selection},colour=host.colour(),paint=host.paint(),body=host.body(),writing=false,preview=null,previewObserver=null,homePreview=null;
    const paintChannel=()=> $('garagePaintChannel').value||'Body';
    const defaultPrimary=()=>TrackDrive.paintDefault(body,'Body',COLOURS.Orange)??COLOURS.Orange;
    const status=text=>{$('garageStatus').textContent=text;};
    const validSelection=value=>{try{return {...catalog.resolveBuild(value).selection};}catch(error){return null;}};
    function read(){
      try{
        const raw=window.localStorage.getItem(KEY);if(!raw)return;
        const data=JSON.parse(raw);if(data?.version!==1 || !Array.isArray(data.setups))return;
        const names=new Set();records=data.setups.flatMap(item=>{
          const selection=validSelection(item?.selection),name=typeof item?.name==='string'?item.name.trim():'';
          if(!name || name.length>48 || names.has(name.toLowerCase()) || !selection || !TrackCarBodies.isPaintColour(item.colour))return [];
          names.add(name.toLowerCase());return [{name,selection,colour:item.colour,paint:TrackCarBodies.paintOverrides(item.paint),body:savedBody(item.body)}];
        }).slice(0,100);
        const active=validSelection(data.active?.selection),activeColour=data.active?.colour;
        if(active && TrackCarBodies.isPaintColour(activeColour)){host.setColour(activeColour);host.setPaint(data.active?.paint);host.setBody(savedBody(data.active?.body),true);host.setBuild(active);}
      }catch(error){}
    }
    function persist(next=records,activeSelection=host.build().selection){
      try{window.localStorage.setItem(KEY,JSON.stringify({version:1,active:{selection:{...activeSelection},colour:host.colour(),paint:host.paint(),body:host.body()},setups:next}));return true;}
      catch(error){return false;}
    }
    function fillPresets(){
      const options=catalog.PRESETS.map(p=>{const option=document.createElement('option');option.value=p.id;option.textContent=p.label;return option;});
      const custom=document.createElement('option');custom.value='custom';custom.textContent='Custom mix';custom.disabled=true;options.push(custom);
      $('garagePreset').replaceChildren(...options);
    }
    function fillBodies(){
      const options=TrackDrive.bodyOptions().map(([value,label])=>{const option=document.createElement('option');option.value=value;option.textContent=label;return option;});
      $('garageBody').replaceChildren(...options);$('garageBody').disabled=!options.length;
    }
    function fillSaved(preferred=''){
      const options=records.map(item=>{const option=document.createElement('option');option.value=item.name;option.textContent=item.name;return option;});
      if(!options.length){const option=document.createElement('option');option.value='';option.textContent='No saved setups yet';options.push(option);}
      $('garageSaved').replaceChildren(...options);$('garageSaved').value=records.some(item=>item.name===preferred)?preferred:(records[0]?.name??'');
      $('garageLoad').disabled=!records.length;$('garageDelete').disabled=!records.length;
    }
    function closePreview(){
      previewObserver?.disconnect();previewObserver=null;
      if(!preview)return;
      TrackDrive.disposeVisual(preview.scene);
      preview.renderer.dispose?.();preview=null;
    }
    function closeHome(){
      if(!homePreview)return;
      TrackDrive.disposeVisual(homePreview.scene);
      homePreview.renderer.dispose?.();homePreview=null;
    }
    function showHome(canvasId='menuCarPreview'){
      $('menuCarBody').textContent=TrackDrive.bodyLabel(host.body());
      $('menuCarSetup').textContent=host.build().label+' setup';
      closeHome();const canvas=$(canvasId),box=canvas.getBoundingClientRect?.();
      const width=Math.round(box?.width??canvas.clientWidth??0),height=Math.round(box?.height??canvas.clientHeight??0);
      if(width<1 || height<1)return;
      let renderer=null,scene=null;
      try{
        renderer=new THREE.WebGLRenderer({canvas,alpha:true,antialias:true});renderer.setPixelRatio(Math.min(window.devicePixelRatio||1,2));renderer.setClearColor?.(0,0);renderer.setSize(width,height,false);
        scene=new THREE.Scene();scene.add(new THREE.HemisphereLight(0xffffff,0x52647a,.9));
        const light=new THREE.DirectionalLight(0xffffff,1.2);light.position.set(5,8,7);scene.add(light);
        const car=window.TrackDrive.createCarModel(host.colour(),host.body(),host.paint());car.group.rotation.y=-.4;scene.add(car.group);
        const half=2.4,aspect=width/height,camera=new THREE.OrthographicCamera(-half*aspect,half*aspect,half,-half,.1,100);
        camera.position.set(6.5,4.8,8);camera.lookAt(new THREE.Vector3(0,.4,0));camera.updateProjectionMatrix();
        homePreview={renderer,scene};renderer.render(scene,camera);
      }catch(error){if(renderer && scene){homePreview={renderer,scene};closeHome();}else renderer?.dispose?.();}
    }
    function update(dt){
      if(!preview || window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches)return;
      preview.car.group.rotation.y+=Math.min(Math.max(Number.isFinite(dt)?dt:0,0),.1)*.35;
      drawPreview();
    }
    function drawPreview(){
      if(!preview)return;
      const appearance=TrackDrive.carBody(body);
      if(preview.body!==appearance){
        TrackDrive.disposeVisual(preview.car.group);
        preview.car=window.TrackDrive.createCarModel(colour,appearance,paint);preview.car.group.position.y=.65;preview.car.group.rotation.y=-.25;preview.scene.add(preview.car.group);preview.body=appearance;
      }
      const canvas=$('garageCarPreview'),box=canvas.getBoundingClientRect?.();
      const width=Math.round(box?.width??canvas.clientWidth??0),height=Math.round(box?.height??canvas.clientHeight??0);
      if(width<1 || height<1)return;
      const camera=preview.camera,half=2.75,aspect=width/height;
      if(preview.width!==width || preview.height!==height){
        camera.left=-half*aspect;camera.right=half*aspect;camera.top=half;camera.bottom=-half;camera.updateProjectionMatrix();
        preview.renderer.setSize(width,height,false);preview.width=width;preview.height=height;
      }
      TrackCarBodies.applyPaint(preview.car.paintChannels,colour,paint);
      preview.renderer.render(preview.scene,camera);
    }
    function openPreview(){
      if(preview){drawPreview();return;}
      let renderer=null,scene=null;
      try{
        renderer=new THREE.WebGLRenderer({canvas:$('garageCarPreview'),alpha:true,antialias:true});
        renderer.setPixelRatio(Math.min(window.devicePixelRatio||1,2));renderer.setClearColor?.(0x000000,0);
        renderer.outputColorSpace=THREE.SRGBColorSpace;renderer.toneMapping=THREE.ACESFilmicToneMapping;renderer.toneMappingExposure=1;
        scene=new THREE.Scene();scene.add(new THREE.HemisphereLight(0xffffff,0x52647a,.8));
        const light=new THREE.DirectionalLight(0xffffff,1.2);light.position.set(5,8,7);scene.add(light);
        for(const [radius,height,y,color] of [[2.8,.18,-.22,0x101a36],[2.72,.07,-.095,0x3ae3f5],[2.58,.05,-.035,0x263b59]]){
          const disc=new THREE.Mesh(new THREE.CylinderGeometry(radius,radius,height,48),new THREE.MeshLambertMaterial({color}));disc.position.y=y;scene.add(disc);
        }
        const appearance=TrackDrive.carBody(body),car=window.TrackDrive.createCarModel(colour,appearance,paint);car.group.position.y=.65;car.group.rotation.y=-.25;scene.add(car.group);
        const camera=new THREE.OrthographicCamera(-4,4,2.75,-2.75,.1,100);camera.position.set(6.5,4.8,8);camera.lookAt(new THREE.Vector3(0,.42,0));
        preview={renderer,scene,camera,car,body:appearance};$('garagePreviewMessage').textContent='Current in-game car';
        if(typeof ResizeObserver!=='undefined'){previewObserver=new ResizeObserver(()=>drawPreview());previewObserver.observe($('garageCarPreview'));}
        drawPreview();
      }catch(error){
        if(scene && renderer){preview={scene,renderer};closePreview();}else renderer?.dispose?.();
        $('garagePreviewMessage').textContent='3D preview unavailable';
      }
    }
    function render(){
      const b=catalog.resolveBuild(draft);$('garagePreset').value=b.preset?.id??'custom';
      const appearance=TrackDrive.carBody(body);
      $('garageBody').value=TrackCarBodies.get(appearance)?appearance:'';$('garageBodyCard').textContent=TrackDrive.bodyLabel(body);$('garageBodyTitle').textContent=TrackDrive.bodyLabel(body);
      $('garagePreviewLabel').textContent=b.label+' setup';$('garageTopSpeed').textContent=Math.round(b.engine.maxSpeed*3.6)+' km/h';
      $('garageAcceleration').textContent=Math.round(b.engine.acceleration*10)+'%';$('garageDriveMetric').textContent=b.drivetrain.shortLabel;
      $('garageSteeringMetric').textContent=b.steering.label;
      const applied=host.build(),metrics=build=>({
        Speed:Math.round(build.engine.maxSpeed*3.6)+' km/h',Pull:Math.round(build.engine.acceleration*10)+'%',
        Corner:Math.round(catalog.tyreResponse(build.tyres,'tarmac').lateralGrip*build.steering.cornering*100)+'%',
        Loose:Math.round(['gravel','dirt','mud'].reduce((sum,surface)=>sum+catalog.tyreResponse(build.tyres,surface).grip,0)/3*100)+'%',
        Stability:Math.round(build.suspension.damping*100)+'%'
      }),current=metrics(applied),candidate=metrics(b);
      for(const name of Object.keys(current))$('garageCompare'+name).textContent=current[name]===candidate[name]?current[name]:`${current[name]} → ${candidate[name]}`;
      for(const [suffix,[key,collection]] of Object.entries(PARTS)){
        const item=b[key],choices=catalog[collection],index=choices.findIndex(choice=>choice.id===item.id);
        $('garage'+suffix+'Value').textContent=item.shortLabel??item.label;$('garage'+suffix+'Help').textContent=item.description;
        $('garage'+suffix+'Prev').disabled=index===0;$('garage'+suffix+'Next').disabled=index===choices.length-1;
      }
      renderPaint();
    }
    function renderPaint(){
      const channel=paintChannel(),value=channel==='Body'?colour:paint[channel];
      const fallback=TrackDrive.paintDefault(body,channel,colour);
      for(const [name,swatch] of Object.entries(COLOURS))$('garageColour'+name).setAttribute('aria-pressed',String(swatch===value));
      $('garageCustomPaint').value=hexColour(value??fallback??0);
      $('garageDefaultPaint').disabled=channel==='Body'?colour===defaultPrimary():value===undefined;
      const help=$('garagePaintHelp');help.hidden=fallback!==null;help.textContent='This body has no faces in the selected paint group.';
      drawPreview();
    }
    function previewPaint(value){
      const channel=paintChannel();
      if(channel==='Body')colour=value??defaultPrimary();
      else{
        paint={...paint};
        if(value===undefined)delete paint[channel];else paint[channel]=value;
      }
      renderPaint();status('Changes are a preview until you apply the setup.');
    }
    function useActiveSetup(){draft={...host.build().selection};colour=host.colour();paint=host.paint();body=savedBody(host.body());}
    function open(){useActiveSetup();$('garagePaintChannel').value='Body';fillSaved();render();openPreview();status('Changes are a preview until you apply the setup.');}
    function apply(){
      if(!validSelection(draft) || !TrackCarBodies.isPaintColour(colour)){status('Choose a valid vehicle setup.');return false;}
      writing=true;let ok=false;const previousColour=host.colour(),previousPaint=host.paint(),previousBody=savedBody(host.body());
      try{if(!host.setColour(colour)){status('Stop driving before changing the vehicle.');return false;}ok=host.setPaint(paint)!==false && host.setBody(body,true)!==false && host.setBuild(draft)!==false;if(!ok){host.setColour(previousColour);host.setPaint(previousPaint);host.setBody(previousBody,true);}}
      finally{writing=false;}
      if(!ok){status('The setup could not be applied.');return false;}
      const saved=persist();render();status(saved?'Setup applied and kept in this browser.':'Setup applied for this session; browser storage is unavailable.');return true;
    }
    function externalChange(build){if(writing)return;persist(records,build.selection);}
    for(const [suffix,[key,collection]] of Object.entries(PARTS))for(const [direction,step] of [['Prev',-1],['Next',1]])$('garage'+suffix+direction).addEventListener('click',()=>{
      const choices=catalog[collection],index=choices.findIndex(item=>item.id===draft[key]),next=Math.max(0,Math.min(choices.length-1,index+step));
      draft={...draft,[key]:choices[next].id};render();status('Changes are a preview until you apply the setup.');
    });
    for(const [name,value] of Object.entries(COLOURS)){
      const swatch=$('garageColour'+name);
      swatch.style.backgroundColor=hexColour(value);
      swatch.addEventListener('click',()=>previewPaint(value));
    }
    $('garagePaintChannel').addEventListener('change',renderPaint);
    $('garageDefaultPaint').addEventListener('click',()=>previewPaint());
    for(const event of ['input','change'])$('garageCustomPaint').addEventListener(event,()=>{
      const value=$('garageCustomPaint').value;
      if(/^#[a-f\d]{6}$/i.test(value))previewPaint(Number.parseInt(value.slice(1),16));
    });
    $('garageBody').addEventListener('change',()=>{const selected=$('garageBody').value;if(TrackCarBodies.get(selected))body=selected;render();status('Changes are a preview until you apply the setup.');});
    $('garagePreset').addEventListener('change',()=>{try{draft={...catalog.resolveBuild($('garagePreset').value).selection};render();status('Preset selected. Apply it to use it for driving.');}catch(error){render();}});
    $('garageReset').addEventListener('click',()=>{draft={...catalog.resolveBuild('balanced').selection};colour=COLOURS.Orange;paint={};body=null;render();status('Balanced orange car restored in the preview. Apply it to use it.');});
    $('garageApply').addEventListener('click',apply);
    $('garageTest').addEventListener('click',()=>{if(apply())host.testDrive();});
    $('garageBack').addEventListener('click',()=>host.back());
    $('garageSave').addEventListener('click',()=>{
      const name=$('garageName').value.trim();
      if(!name || name.length>48){status('Enter a setup name of up to 48 characters.');return;}
      if(records.some(item=>item.name.toLowerCase()===name.toLowerCase())){status('That name already exists. Choose a different name.');return;}
      if(records.length>=100){status('The garage can store up to 100 setups.');return;}
      const next=[...records,{name,selection:{...draft},colour,paint:{...paint},body}];
      if(!persist(next)){status('Could not save: browser storage is unavailable or full.');return;}
      records=next;fillSaved(name);status('Setup saved in this browser. Apply it when you are ready to drive.');
    });
    $('garageLoad').addEventListener('click',()=>{
      const item=records.find(record=>record.name===$('garageSaved').value);if(!item)return;
      draft={...item.selection};colour=item.colour;paint={...item.paint};body=item.body;$('garageName').value=item.name;render();status('Saved setup loaded for preview. Apply it to use it.');
    });
    $('garageDelete').addEventListener('click',()=>{
      const item=records.find(record=>record.name===$('garageSaved').value);if(!item)return;
      if(typeof window.confirm==='function' && !window.confirm(`Delete the saved setup “${item.name}”?`))return;
      const next=records.filter(record=>record!==item);
      if(!persist(next)){status('Could not delete: browser storage is unavailable.');return;}
      records=next;fillSaved();status('Saved setup deleted. The current car is unchanged.');
    });
    window.addEventListener('resize',drawPreview);window.addEventListener('pagehide',()=>{closePreview();closeHome();});
    fillPresets();fillBodies();read();useActiveSetup();fillSaved();render();
    return {open,close:closePreview,showHome,closeHome,update,externalChange,apply,refreshBodies(){fillBodies();render();},get selection(){return {...draft};},get colour(){return colour;},get setups(){return records.map(item=>({...item,selection:{...item.selection},paint:{...item.paint}}));}};
  }
  window.TrackGarage={create,KEY,COLOURS};
})();
