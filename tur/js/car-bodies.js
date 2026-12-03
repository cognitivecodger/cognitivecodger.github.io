/* BlockForm version 1 body geometry and static asset catalogue. */
(function(){
  'use strict';
  const FACE_VERTS=[[3,2,6,7],[1,0,4,5],[0,3,7,4],[2,1,5,6],[4,7,6,5],[0,1,2,3]];
  const palette={Body:0xdd5149,Secondary:0xe5e3d9,Trim:0x344350,Accent:0xf9bf69,Glass:0x2d4e62,Headlight:0xfff0b7,BrakeLight:0xfa4354,Metal:0xb3bdc8};
  const catalogue=new Map(),sharedGeometry=new WeakSet();
  const prefix='blockform:';
  let loading=null;

  const validFilename=name=>typeof name==='string'&&/\.json$/i.test(name)&&!/[\\/:*?"<>|%\x00-\x1f]/.test(name)&&!name.includes('..');
  const isBodyId=id=>typeof id==='string'&&id.startsWith(prefix)&&validFilename(id.slice(prefix.length));
  const validColour=value=>typeof value==='string'&&/^#[a-f\d]{6}$/i.test(value);
  const colour=value=>parseInt(value.slice(1),16);
  const add=(a,b)=>a.map((v,i)=>v+b[i]);
  const sub=(a,b)=>a.map((v,i)=>v-b[i]);
  const mul=(a,s)=>a.map(v=>v*s);
  const lerp=(a,b,t)=>a.map((v,i)=>v+(b[i]-v)*t);
  const dot=(a,b)=>a.reduce((sum,v,i)=>sum+v*b[i],0);
  const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
  const centre=points=>mul(points.reduce(add,[0,0,0]),1/points.length);
  const unit=v=>{
    const length=Math.hypot(...v);
    if(!Number.isFinite(length)||length<1e-12)throw Error('Degenerate face or detail');
    return mul(v,1/length);
  };
  const normal=(a,b,c)=>unit(cross(sub(b,a),sub(c,a)));
  const bounded=(value,fallback,min,max)=>{
    const parsed=Number(value)||fallback;
    return Math.max(min,Math.min(max,parsed));
  };

  function compile(project){
    if(project?.format!=='blockform-car-studio'||project.version!==1||!Array.isArray(project.blocks)||!project.blocks.length)throw Error('Expected a version 1 BlockForm car project with blocks');
    const blocks=new Map(),min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];
    for(const block of project.blocks){
      const id=block?.id,vertices=block?.vertices;
      if(typeof id!=='string'||!id||blocks.has(id)||!Array.isArray(vertices)||vertices.length!==8||
        vertices.some(p=>!Array.isArray(p)||p.length!==3||!p.every(Number.isFinite)))throw Error('Invalid or duplicate block: '+(id??'(unnamed)'));
      for(const p of vertices)for(let i=0;i<3;i++){min[i]=Math.min(min[i],p[i]);max[i]=Math.max(max[i],p[i]);}
      blocks.set(id,{...block,centre:centre(vertices)});
    }
    // Fit the stock body envelope with one scale and keep the TUR chassis origin.
    const spans=sub(max,min),scale=Math.min(1.72/spans[0],1.10/spans[1],3.5/spans[2]);
    if(!spans.every(span=>Number.isFinite(span)&&span>0)||!Number.isFinite(scale)||scale<=0)throw Error('Invalid vehicle bounds');
    const {frontZ,rearZ,frontX,rearX,radius}=project.wheels??{};
    const hasGuides=Number.isFinite(frontZ)&&Number.isFinite(rearZ)&&frontZ>rearZ&&
      rearZ>=min[2]&&frontZ<=max[2]&&Number.isFinite(radius)&&radius>0&&2*radius<=spans[2];
    const tyreRadius=hasGuides?radius*scale:0;
    // BlockForm draws the guide at Y=0. Place its tyre on the same nominal
    // ground plane as the stock model, keeping the body and lights aligned.
    const pivot=[(min[0]+max[0])/2,hasGuides?0:min[1],(min[2]+max[2])/2];
    const yOffset=hasGuides?tyreRadius-.65:-.19;
    const transform=p=>add(mul(sub(p,pivot),scale),[0,yOffset,0]);
    const axleWheels=(x,z)=>{
      const distance=Number.isFinite(x)&&x>=0?x:2.025;
      return [transform([-distance,0,z]),transform([distance,0,z])];
    };
    // Keep the existing visual tyre fit around each guide plane. The tyre
    // extends half its width to either side of this centre.
    const wheelLayout=hasGuides?{
      radius:tyreRadius,
      front:axleWheels(frontX,frontZ),
      rear:axleWheels(rearX,rearZ)
    }:null;
    const colours=Object.fromEntries(Object.entries(palette).map(([name,fallback])=>[name,validColour(project.colors?.[name])?colour(project.colors[name]):fallback]));
    const batches=new Map();
    function triangle(a,b,c,material,faceColour=null,lens=null){
      const n=normal(a,b,c),custom=validColour(faceColour);
      const tint=custom?colour(faceColour):colours[material];
      const key=custom?'face:'+tint:lens??material;
      if(!batches.has(key))batches.set(key,{material:key,tint,positions:[],normals:[]});
      const batch=batches.get(key);
      for(const p of [a,b,c]){batch.positions.push(...transform(p));batch.normals.push(...n);}
    }
    function quad([a,b,c,d],material,faceColour=null,lens=null){
      triangle(a,b,c,material,faceColour,lens);
      triangle(a,c,d,material,faceColour,lens);
    }
    function face(block,index){
      const corners=FACE_VERTS[index].map(i=>block.vertices[i]),middle=centre(corners);
      const n=normal(...corners),reverse=dot(n,sub(middle,block.centre))<0;
      return {corners,middle,n:reverse?mul(n,-1):n,reverse};
    }
    for(const block of blocks.values()){
      try{
        for(let index=0;index<FACE_VERTS.length;index++){
          const {corners,reverse}=face(block,index),[a,b,c,d]=corners;
          // BlockForm's winding correction keeps the diagonal between a and c.
          const outward=reverse?[a,d,c,b]:corners;
          const name=block.materials?.[index]||'Body';
          quad(outward,Object.hasOwn(colours,name)?name:'Unknown',block.faceColors?.[index]);
        }
      }catch(error){throw Error('Block '+block.id+': '+error.message);}
    }

    const details=project.details??{},anchors={};
    const headlightsOnTop=details.headMount==='top',brakesOnTop=details.brakeMount==='top';
    const headSize=bounded(details.headSize,.52,.04,1),brakeHeight=bounded(details.brakeSize,.35,.04,1.5);
    const roundBrake=details.brakeShape==='round',brakeWidth=roundBrake?brakeHeight:bounded(details.brakeWidth,.38,.04,1.5);
    function lamp(host,index,name,material,isRound,width,height,position){
      if(!host)return;
      const {corners,n}=face(host,index),[a,b,c,d]=corners;
      const t=Number.isFinite(position)?Math.max(0,Math.min(1,position)):.5;
      // The ordered top face runs rear to front. On the upright faces the
      // lower two vertices interpolate to the upper two.
      const middle=index===4?centre([lerp(a,b,t),lerp(d,c,t)]):centre([lerp(a,d,t),lerp(b,c,t)]);
      anchors[name]=transform(add(middle,mul(n,.03)));
      if(details.show===false)return;
      const origin=add(middle,mul(n,.026)),side=unit(sub(corners[1],corners[0])),up=unit(cross(n,side));
      const point=(x,y)=>add(origin,add(mul(side,x),mul(up,y)));
      const lens=material+'Lens';
      if(!isRound){
        const w=width/2,h=height/2;
        quad([point(-w,-h),point(w,-h),point(w,h),point(-w,h)],material,null,lens);
        return;
      }
      const radius=Math.max(.02,Math.min(width,height)/2);
      const edge=i=>point(radius*Math.cos(i*Math.PI/8),radius*Math.sin(i*Math.PI/8));
      for(let i=0;i<16;i++)triangle(origin,edge(i),edge(i+1),material,null,lens);
    }
    for(const [col,side] of [[0,'L'],[2,'R']]){
      lamp(blocks.get('front_1_'+col),headlightsOnTop?4:0,'Headlight_'+side,'Headlight',details.headShape!=='square',headSize,headSize,details.headPosition);
      lamp(blocks.get('rear_0_'+col),brakesOnTop?4:1,'BrakeLight_'+side,'BrakeLight',roundBrake,brakeWidth,brakeHeight,details.brakePosition);
    }
    const grille=blocks.get('front_1_1');
    if(grille&&details.show!==false){
      const {corners,middle,n}=face(grille,0),[a,b,,d]=corners;
      const width=bounded(details.grilleScale,.72,.05,1),height=.48;
      const x=mul(sub(b,a),width/2),y=mul(sub(d,a),height/2);
      const origin=add(middle,mul(n,.028));
      const panel=width===height?corners.map(p=>add(origin,mul(sub(p,middle),width))):
        [[-1,-1],[1,-1],[1,1],[-1,1]].map(([u,v])=>add(origin,add(mul(x,u),mul(y,v))));
      if(dot(normal(...panel),n)<0)panel.splice(1,3,panel[3],panel[2],panel[1]);
      quad(panel,'Trim');
    }
    const parts=[];
    let triangles=0;
    for(const batch of batches.values()){
      const positions=new Float32Array(batch.positions);
      if(!positions.every(Number.isFinite))throw Error('Body vertices cannot be represented in the game mesh');
      const geometry=new THREE.BufferGeometry();
      geometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
      geometry.setAttribute('normal',new THREE.Float32BufferAttribute(batch.normals,3));
      sharedGeometry.add(geometry);
      parts.push({geometry,material:batch.material,tint:batch.tint??0xee88ee});
      triangles+=positions.length/9;
    }
    return {parts,anchors,triangles,wheelLayout};
  }

  function instantiate(compiled,paint){
    const group=new THREE.Group(),tailMaterials=[];
    let bodyMaterial=null;
    for(const {geometry,material,tint} of compiled.parts){
      const isPaint=material==='Body',isTail=material==='BrakeLightLens';
      const color=isPaint?(paint??tint):tint;
      const surface=material==='HeadlightLens'?new THREE.MeshBasicMaterial({color}):
        new THREE.MeshLambertMaterial(isTail?{color,emissive:color,emissiveIntensity:.4}:{color});
      surface.name=material;
      if(isPaint)bodyMaterial=surface;
      if(isTail)tailMaterials.push(surface);
      const mesh=new THREE.Mesh(geometry,surface);
      mesh.castShadow=!isTail&&material!=='HeadlightLens';mesh.receiveShadow=mesh.castShadow;
      group.add(mesh);
    }
    return {group,bodyMaterial,tailMaterials,anchors:compiled.anchors,wheelLayout:compiled.wheelLayout};
  }

  function load(base=document.baseURI){
    if(loading)return loading;
    loading=(async()=>{
      const folder=new URL('assets/CarBodies/',base);
      async function read(filename){
        const response=await window.fetch(new URL(encodeURIComponent(filename),folder),{redirect:'error'});
        if(!response.ok)throw Error('HTTP '+response.status);
        return response.text();
      }
      let manifest;
      try{manifest=await read('carbodylist.txt');}
      catch(error){console.warn('TUR car bodies: carbodylist.txt: '+error.message);return;}
      const names=new Map();
      for(const line of manifest.split(/\r?\n/)){
        const name=line.trim();
        if(!name||name.startsWith('#'))continue;
        if(!validFilename(name)){console.warn('TUR car bodies: invalid filename '+name);continue;}
        const id=prefix+name.toLowerCase();
        if(!names.has(id))names.set(id,name);
      }
      const found=await Promise.all(Array.from(names,async([id,filename])=>{
        try{
          const project=JSON.parse((await read(filename)).replace(/^\uFEFF/,''));
          const compiled=compile(project),fileLabel=filename.replace(/(?:\.blockcar)?\.json$/i,'').replace(/_+/g,' ').trim();
          const projectName=typeof project.projectName==='string'?project.projectName.replace(/_+/g,' ').trim():'';
          const label=/^my blockform car$/i.test(projectName)?fileLabel:(projectName||fileLabel);
          if(project.wheels?.cut===true)console.warn('TUR car bodies: '+filename+': experimental wheel-arch cuts were skipped.');
          return {id,filename,project,compiled,label,fileLabel};
        }catch(error){console.warn('TUR car bodies: '+filename+': '+error.message);return null;}
      }));
      const labelCounts=new Map();
      for(const entry of found)if(entry)labelCounts.set(entry.label,(labelCounts.get(entry.label)??0)+1);
      for(const entry of found){
        if(!entry)continue;
        if(labelCounts.get(entry.label)>1)entry.label+=' ('+entry.fileLabel+')';
        catalogue.set(entry.id,entry);
      }
    })();
    return loading;
  }
  window.TrackCarBodies={load,compile,instantiate,isBodyId,get:id=>catalogue.get(id),list:()=>Array.from(catalogue.values()),isShared:geometry=>sharedGeometry.has(geometry)};
})();
