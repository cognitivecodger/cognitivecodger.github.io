/* BlockForm version 1 body geometry and static asset catalogue. */
(function(){
  'use strict';
  const FACE_VERTS=[[3,2,6,7],[1,0,4,5],[0,3,7,4],[2,1,5,6],[4,7,6,5],[0,1,2,3]];
  const palette={Body:0xdd5149,Secondary:0xe5e3d9,Trim:0x344350,Accent1:0xf9bf69,Accent2:0x38b7c6,Glass:0x2d4e62,Headlight:0xfff0b7,BrakeLight:0xfa4354,Metal:0xb3bdc8};
  const EXTRA_PAINT=['Secondary','Accent1','Accent2'];
  const isPaintColour=value=>Number.isInteger(value)&&value>=0&&value<=0xffffff;
  function paintOverrides(value){
    return Object.fromEntries(EXTRA_PAINT.filter(key=>isPaintColour(value?.[key])).map(key=>[key,value[key]]));
  }
  function paintDefaults(compiled){
    return Object.fromEntries(EXTRA_PAINT.map(key=>[key,compiled?.parts.find(part=>part.material===key)?.tint??palette[key]]));
  }
  function applyPaint(channels,primary,paint){
    for(const [key,{material,tint,optional}] of Object.entries(channels)){
      const override=key==='Body'?primary:paint?.[key];
      const colour=override??tint??primary;
      if(material.color?.setHex)material.color.setHex(colour);else material.color=colour;
      if(optional)for(const mesh of optional)mesh.visible=override!==undefined;
    }
  }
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
  const positiveScale=value=>Number.isFinite(value)&&value>0;
  const lampLength=(value,fallback)=>Number.isFinite(value)?Math.max(.04,Math.min(1.5,value)):fallback;
  const lampPosition=value=>Number.isFinite(value)?Math.max(0,Math.min(1,value)):.5;
  function detailCentre([a,b,c,d],index,position,horizontalPosition,side){
    const t=lampPosition(position),across=lampPosition(horizontalPosition);
    const u=(index===1?side==='R':side==='L')?across:1-across;
    // Top faces run rear to front. Upright faces run bottom to top.
    return index===4?lerp(lerp(a,b,t),lerp(d,c,t),u):lerp(lerp(a,d,t),lerp(b,c,t),u);
  }

  function faceDecalTriangles(outline,face,n,flipped){
    const [a,b,c,d]=flipped?[face[1],face[2],face[3],face[0]]:face;
    const offset=mul(n,.028);
    const lifted=outline.map(p=>add(p,offset));
    const flat=[[lifted[0],lifted[1],lifted[2]],[lifted[0],lifted[2],lifted[3]]];
    const firstPlane=normal(a,b,c);
    if(Math.abs(dot(firstPlane,sub(d,a)))<1e-7)return flat;
    // Clip the outline to each side of the rendered diagonal, then place it on that triangle's plane.
    const seamNormal=cross(sub(c,a),n),triangles=[];
    for(const [edge,plane] of [[b,firstPlane],[d,normal(a,c,d)]]){
      const direction=Math.sign(dot(seamNormal,sub(edge,a))),alignment=dot(plane,n);
      if(!direction||Math.abs(alignment)<1e-6)return flat;
      const distance=p=>dot(seamNormal,sub(p,a))*direction;
      const points=[];
      for(let i=0;i<outline.length;i++){
        const p=outline[i],q=outline[(i+1)%outline.length],dp=distance(p),dq=distance(q);
        if(dp>=0)points.push(p);
        if(dp*dq<0)points.push(lerp(p,q,dp/(dp-dq)));
      }
      const onFace=points.map(p=>add(add(p,mul(n,-dot(plane,sub(p,a))/alignment)),offset));
      for(let i=1;i+1<onFace.length;i++){
        const [p,q,r]=[onFace[0],onFace[i],onFace[i+1]];
        if(Math.hypot(...cross(sub(q,p),sub(r,p)))>1e-12)triangles.push([p,q,r]);
      }
    }
    return triangles;
  }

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
    // Authored overall scale locks the original fit so size edits survive import.
    const spans=sub(max,min),stockFit=Math.min(1.72/spans[0],1.10/spans[1],3.5/spans[2]);
    const scale=positiveScale(project.turFit)?project.turFit:stockFit;
    const applied=project.appliedScale;
    const [sx,sy,sz]=Array.isArray(applied)&&applied.length===3&&applied.every(positiveScale)?applied:[1,1,1];
    if(!spans.every(positiveScale)||!positiveScale(scale))throw Error('Invalid vehicle bounds');
    const {frontZ,rearZ,frontX,rearX,radius,frontY:authoredFrontY,rearY:authoredRearY}=project.wheels??{};
    const hasGuides=Number.isFinite(frontZ)&&Number.isFinite(rearZ)&&frontZ>rearZ&&
      rearZ>=min[2]&&frontZ<=max[2]&&Number.isFinite(radius)&&radius>0&&2*radius<=spans[2];
    const tyreRadius=hasGuides?radius*scale:0;
    // Level the authored axle line on TUR's ground plane. Any rake belongs to
    // the shell and its details while the physics still supplies suspension travel.
    const frontY=hasGuides&&Number.isFinite(authoredFrontY)?authoredFrontY:0;
    const rearY=hasGuides&&Number.isFinite(authoredRearY)?authoredRearY:0;
    const pitch=frontY===rearY?0:Math.atan2(frontY-rearY,frontZ-rearZ);
    const cos=Math.cos(pitch),sin=Math.sin(pitch);
    const rotate=([x,y,z])=>[x,y*cos-z*sin,y*sin+z*cos];
    const centreZ=(min[2]+max[2])/2;
    const axleY=pitch?rearY+(frontY-rearY)*(centreZ-rearZ)/(frontZ-rearZ):frontY;
    const pivot=[(min[0]+max[0])/2,hasGuides?axleY:min[1],centreZ];
    const yOffset=hasGuides?tyreRadius-.65:-.19;
    const transform=p=>add(mul(rotate(sub(p,pivot)),scale),[0,yOffset,0]);
    const bounds={min:transform(min),max:transform(max)};
    if(pitch){
      bounds.min.fill(Infinity);bounds.max.fill(-Infinity);
      for(const block of blocks.values())for(const p of block.vertices){
        const vertex=transform(p);
        for(let i=0;i<3;i++){
          bounds.min[i]=Math.min(bounds.min[i],vertex[i]);
          bounds.max[i]=Math.max(bounds.max[i],vertex[i]);
        }
      }
    }
    const axleWheels=(x,y,z)=>{
      const distance=Number.isFinite(x)&&x>=0?x:2.025;
      return [transform([-distance,y,z]),transform([distance,y,z])];
    };
    // Keep the existing visual tyre fit around each guide plane. The tyre
    // extends half its width to either side of this centre.
    const wheelLayout=hasGuides?{
      radius:tyreRadius,
      ...(sx!==1?{widthScale:sx}:{}),
      front:axleWheels(frontX,frontY,frontZ),
      rear:axleWheels(rearX,rearY,rearZ)
    }:null;
    const savedColours=project.colors;
    const colours=Object.fromEntries(Object.entries(palette).map(([name,fallback])=>{
      const value=name==='Accent1'&&!validColour(savedColours?.Accent1)?savedColours?.Accent:savedColours?.[name];
      return [name,validColour(value)?colour(value):fallback];
    }));
    const batches=new Map();
    function triangle(a,b,c,material,faceColour=null,lens=null){
      const n=rotate(normal(a,b,c)),custom=validColour(faceColour);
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
    function face(block,index,flipped=false){
      const corners=FACE_VERTS[index].map(i=>block.vertices[i]);
      // The quad emitter always cuts its first and third corners. Rotating
      // the order by one corner selects the other diagonal.
      if(flipped)corners.push(corners.shift());
      const middle=centre(corners);
      const n=normal(...corners),reverse=dot(n,sub(middle,block.centre))<0;
      return {corners,middle,n:reverse?mul(n,-1):n,reverse};
    }
    for(const block of blocks.values()){
      try{
        const flipped=Array.isArray(block.flippedDiagonals)?block.flippedDiagonals:[];
        for(let index=0;index<FACE_VERTS.length;index++){
          const {corners,reverse}=face(block,index,flipped[index]===true),[a,b,c,d]=corners;
          // Winding correction keeps the selected diagonal.
          const outward=reverse?[a,d,c,b]:corners;
          const group=block.materials?.[index]||'Body',name=group==='Accent'?'Accent1':group;
          quad(outward,Object.hasOwn(colours,name)?name:'Unknown',block.faceColors?.[index]);
        }
      }catch(error){throw Error('Block '+block.id+': '+error.message);}
    }

    const details=project.details??{},anchors={};
    const oldHeadSize=bounded(details.headSize,.52,.04,1),oldBrakeHeight=bounded(details.brakeSize,.35,.04,1.5);
    const head={oval:details.headShape!=='square'&&details.headShape!=='rectangle',
      width:lampLength(details.headWidth,oldHeadSize),height:lampLength(details.headHeight,oldHeadSize),
      position:details.headPosition,horizontalPosition:details.headHorizontalPosition};
    const brake={oval:details.brakeShape==='round'||details.brakeShape==='oval',
      width:lampLength(details.brakeWidth,.38),height:lampLength(details.brakeHeight,oldBrakeHeight),
      position:details.brakePosition,horizontalPosition:details.brakeHorizontalPosition};
    if(!Object.hasOwn(details,'brakeHeight') && details.brakeShape!=='oval'){
      brake.width=brake.oval?oldBrakeHeight:bounded(details.brakeWidth,.38,.04,1.5);
      // Preserve the dimensions of legacy top rectangles on their original axes.
      if(details.brakeMount==='top' && !brake.oval)[brake.width,brake.height]=[brake.height,brake.width];
    }
    function lamp(host,index,side,material,{oval,width,height,position,horizontalPosition}){
      if(!host)return;
      const {corners,n}=face(host,index),middle=detailCentre(corners,index,position,horizontalPosition,side);
      anchors[`${material}_${side}`]=transform(add(middle,mul(n,.03)));
      if(details.show===false)return;
      const origin=add(middle,mul(n,.026)),axis=unit(sub(corners[1],corners[0])),perpendicular=unit(cross(n,axis)),top=index===4;
      const halfAlong=(top?height*sz:width*sx)/2,halfAcross=(top?width*sx:height*sy)/2;
      const point=(x,y)=>add(origin,add(mul(axis,x*halfAlong),mul(perpendicular,y*halfAcross)));
      const lens=material+'Lens';
      if(!oval){
        quad([point(-1,-1),point(1,-1),point(1,1),point(-1,1)],material,null,lens);
        return;
      }
      const edge=i=>point(Math.cos(i*Math.PI/8),Math.sin(i*Math.PI/8));
      for(let i=0;i<16;i++)triangle(origin,edge(i),edge(i+1),material,null,lens);
    }
    for(const [col,side] of [[0,'L'],[2,'R']]){
      lamp(blocks.get('front_1_'+col),details.headMount==='top'?4:0,side,'Headlight',head);
      lamp(blocks.get('rear_0_'+col),details.brakeMount==='top'?4:1,side,'BrakeLight',brake);
    }
    const grille=blocks.get('front_1_1');
    if(grille&&details.show!==false){
      const {corners,n}=face(grille,0),[a,b,c,d]=corners;
      const width=bounded(details.grilleScale,.72,.05,1);
      const halfHeight=(Number.isFinite(details.grilleHeight)?Math.max(.05,Math.min(1,details.grilleHeight)):.48)/2;
      const position=Number.isFinite(details.grillePosition)?details.grillePosition:.5;
      const t=Math.max(halfHeight,Math.min(1-halfHeight,position));
      const left=(1-width)/2,right=1-left,bottom=t-halfHeight,top=t+halfHeight;
      const outline=[[left,bottom],[right,bottom],[right,top],[left,top]].map(([u,v])=>lerp(lerp(a,d,v),lerp(b,c,v),u));
      if(dot(normal(...outline),n)<0)outline.reverse();
      for(const [p,q,r] of faceDecalTriangles(outline,corners,n,Array.isArray(grille.flippedDiagonals)&&grille.flippedDiagonals[0]===true)){
        triangle(p,q,r,'Trim');
      }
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
    return {parts,anchors,triangles,wheelLayout,bounds};
  }

  function instantiate(compiled,primary,paint){
    const group=new THREE.Group(),tailMaterials=[],paintChannels={};
    for(const {geometry,material,tint} of compiled.parts){
      const isTail=material==='BrakeLightLens';
      const surface=material==='HeadlightLens'?new THREE.MeshBasicMaterial({color:tint}):
        new THREE.MeshLambertMaterial(isTail?{color:tint,emissive:tint,emissiveIntensity:.4}:{color:tint});
      surface.name=material;
      if(material==='Body'||EXTRA_PAINT.includes(material))paintChannels[material]={material:surface,tint};
      if(isTail)tailMaterials.push(surface);
      const mesh=new THREE.Mesh(geometry,surface);
      mesh.castShadow=!isTail&&material!=='HeadlightLens';mesh.receiveShadow=mesh.castShadow;
      group.add(mesh);
    }
    applyPaint(paintChannels,primary,paintOverrides(paint));
    return {group,bodyMaterial:paintChannels.Body?.material??null,paintChannels,tailMaterials,anchors:compiled.anchors,wheelLayout:compiled.wheelLayout};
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
  window.TrackCarBodies={load,compile,instantiate,isBodyId,isPaintColour,paintOverrides,paintDefaults,applyPaint,get:id=>catalogue.get(id),list:()=>Array.from(catalogue.values()),isShared:geometry=>sharedGeometry.has(geometry)};
})();
