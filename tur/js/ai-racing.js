/* Predictive racing controller with shared manoeuvres for safety situations. */
(function(){
  'use strict';
  const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
  const angle=v=>Math.atan2(Math.sin(v),Math.cos(v));
  const DEFAULTS=Object.freeze({lateral:18,gripExponent:.5,lookFactor:.4,speedGain:.32,braking:8,acceleration:4,lineMargin:.9,lineTime:0,jumpScale:1,exitPreview:0});
  const sharedProfiles=new WeakMap();
  // Frozen separately from the tuning defaults: this is the exact controller
  // configuration tested against the player, and must not silently drift.
  const NORMAL_REFERENCE_V1=Object.freeze({id:'normal-reference-v1',name:'Normal Reference V1',decisionDifficulty:'hard',parameters:Object.freeze({lateral:30,gripExponent:.6314,lookFactor:.3324,speedGain:.7082,braking:7.4767,acceleration:4.5467,lineMargin:.8228,lineTime:.4601,jumpScale:.88}),personality:Object.freeze({lane:-.42,speed:1,corner:1,look:16,steer:1.5,side:-1,brake:1,steerLook:10,overtake:.5,handbrake:0,handbrakeCadence:7})});
  const hardParameters=Object.freeze({...NORMAL_REFERENCE_V1.parameters,lookFactor:.31,lineMargin:.8,braking:7.3,acceleration:9,speedGain:.95,exitPreview:6});
  const sweepingHardParameters=Object.freeze({...NORMAL_REFERENCE_V1.parameters,lookFactor:.55,lineMargin:.45,lineTime:.75,exitPreview:4});
  // Difficulty controls driving decisions. The vehicle is selected separately.
  const RACE_PROFILES=Object.freeze({
    easy:Object.freeze({name:'Easy',parameters:NORMAL_REFERENCE_V1.parameters,personality:Object.freeze({...NORMAL_REFERENCE_V1.personality,speed:.86,corner:.75})}),
    normal:Object.freeze({name:NORMAL_REFERENCE_V1.name,parameters:NORMAL_REFERENCE_V1.parameters,personality:NORMAL_REFERENCE_V1.personality}),
    hard:Object.freeze({name:'Hard',parameters:hardParameters,personality:NORMAL_REFERENCE_V1.personality})
  });
  function raceProfile(difficulty,runtime){
    const profile=RACE_PROFILES[difficulty]??RACE_PROFILES.normal;
    if(difficulty!=='hard')return profile;
    // A longer look keeps broad turns flowing, but can cut across short
    // chicanes or reach beyond a jump. Use it only on sweeping, gap-free roads.
    const sweeping=runtime.pieces.every(piece=>!piece.isGap&&Math.abs(piece.angle)*Math.PI/180/Math.max(1,piece.length)<.055);
    return sweeping?{...profile,parameters:sweepingHardParameters}:profile;
  }
  // Traffic preferences are separate from vehicle physics and the calibrated
  // speed profile. Values are intentionally modest and deterministic.
  const PERSONALITIES=Object.freeze([
    {id:'professional',name:'The Professional',passSide:0,headway:1,lineBias:0,variation:0,defense:0},
    {id:'bully',name:'The Bully',passSide:1,headway:.85,lineBias:.12,variation:.1,defense:.55,passReach:1.12},
    {id:'technician',name:'The Technician',passSide:-.35,headway:1.12,lineBias:-.08,variation:.045,defense:.08,passReach:.92,passBend:.085},
    {id:'charger',name:'The Charger',passSide:-.8,headway:.87,lineBias:-.12,variation:.09,defense:.16,passReach:1.08,passBend:.135},
    {id:'strategist',name:'The Strategist',passSide:.4,headway:1.15,lineBias:.1,variation:.055,defense:.19,passReach:.82,passBend:.095},
    {id:'opportunist',name:'The Opportunist',passSide:0,headway:.93,lineBias:.16,variation:.145,defense:.12,passReach:1.24},
    {id:'defender',name:'The Defender',passSide:-.4,headway:1.04,lineBias:-.1,variation:.065,defense:.85,passReach:.94},
    {id:'wildcard',name:'The Wildcard',passSide:.6,headway:1,lineBias:0,variation:.25,defense:.24,passReach:1.04}
  ].map(Object.freeze));
  const DRIVERS=Object.freeze([
    ['blue','Alex Sterling',0x28a6dd,'Balances passing and following, with a consistent racing line.'],
    ['red','Max Steel',0xe65555,'Follows closely, favours passing on the right and defends firmly.'],
    ['purple','Felix Vector',0xb67be3,'Leaves more room, prefers clean passes and varies the racing line very little.'],
    ['green','Jack Rush',0x6bbf59,'Closes gaps quickly, favours the left and is willing to pass in bends.'],
    ['pink','Sophie Chase',0xe879b1,'Leaves a larger gap and waits for a clearer opportunity to pass.'],
    ['white','Dylan Swift',0xe6e8ed,'Looks farther ahead for passing opportunities and varies the approach.'],
    ['teal','Marcus Shield',0x37c7ad,'Guards the inside line more readily when a rival closes in.'],
    ['orange','Riley Storm',0xf6ad42,'Varies the approach most, with a preference for passing on the right.']
  ].map(([id,name,colour,description],index)=>Object.freeze({id,name,colour,description,personality:PERSONALITIES[index]})));
  function identifyDriver(id,name){
    const old=/^AI [1-8] \((Blue|Red|Purple|Green|Pink|White|Teal|Orange)\)$/i.exec(name??'');
    return DRIVERS.find(driver=>driver.id===id)??DRIVERS.find(driver=>driver.name===name||driver.id===old?.[1].toLowerCase());
  }
  const LIMITS=Object.freeze({lateral:[8,30],gripExponent:[0,1],lookFactor:[.1,.9],speedGain:[.1,1],braking:[3,18],acceleration:[1,10],lineMargin:[.4,2],lineTime:[0,1],jumpScale:[.88,1],exitPreview:[0,6]});
  function parameters(values={}){const result={...DEFAULTS};for(const [key,value] of Object.entries(values)){if(!LIMITS[key]||!Number.isFinite(value)||value<LIMITS[key][0]||value>LIMITS[key][1])throw Error(`Invalid racing AI parameter: ${key}`);result[key]=value;}return result;}
  // A short, straight elevated gap can defeat the geometric estimate. Probe
  // it with the actual suspension and road mesh before attempting a new plan.
  // This runs at setup, and the navigator caches both supported and failed gaps.
  function probeElevatedJump(nav,runtime,world,size,jump){
    const direction=nav.direction,lip=nav.point(jump.launch-.1*direction);
    const landing=nav.point(jump.launch+(jump.gapLength+.2)*direction);
    if(!world||!jump.straight||landing.y<=lip.y+.05||Math.abs(angle(landing.yaw-lip.yaw))>.25)return null;
    const cache=nav.elevatedJumpProbes??=new Map();
    if(cache.has(jump.launch))return cache.get(jump.launch);
    const approach=nav.point(jump.launch-12*direction);
    if(nav.isGap(approach.index)||Math.abs(angle(approach.yaw-lip.yaw))>.16){cache.set(jump.launch,null);return null;}
    let landingStraight=0;
    for(let distance=1;distance<=30;distance++){
      const p=nav.point(jump.launch+(jump.gapLength+distance)*direction);
      if(nav.isGap(p.index)||Math.abs(angle(p.yaw-landing.yaw))>.18||Math.hypot(p.x-landing.x,p.z-landing.z)<distance-.8)break;
      landingStraight=distance;
    }
    const results=[];
    const physicalBuild=window.TrackVehicle.resolveBuild(nav.build);
    const maxSpeed=physicalBuild.engine.maxSpeed;
    for(const fraction of [.58,.66,.74,.82,.9,.96,1]){
      const target=maxSpeed*fraction;
      const sim=window.TrackVehicle.create(world,runtime,approach.index,{scale:size.scale,build:nav.build,upgrades:nav.upgrades,direction,spawnPose:{...approach,yaw:approach.yaw*180/Math.PI},allowSurfaceRejoin:true});
      const s=sim.state;
      sim.advance(.12,{throttle:0,steer:0});
      s.vx=Math.sin(approach.yaw)*target;s.vz=Math.cos(approach.yaw)*target;
      let launched=false,launchSpeed=0,airFrames=0;
      for(let frame=0;frame<180;frame++){
        const speed=Math.hypot(s.vx,s.vz),forward=s.vx*Math.sin(s.yaw)+s.vz*Math.cos(s.yaw);
        const throttle=launched?0:clamp((.7+.012*forward**2)/physicalBuild.engine.acceleration+(target-forward)*.71,-1,1);
        const aim=nav.point(nav.locate(s).distance+direction*5);
        sim.advance(1/60,{throttle,steer:launched?0:-clamp(angle(Math.atan2(aim.x-s.x,aim.z-s.z)-s.yaw)*1.5,-1,1)});
        if(s.collisions||s.resets)break;
        if(!s.grounded){airFrames++;if(!launched&&airFrames>=2&&Math.hypot(s.x-lip.x,s.z-lip.z)<5){launched=true;launchSpeed=speed;}}
        else {
          airFrames=0;
          if(!launched||s.grounded<3)continue;
          const dx=s.x-landing.x,dz=s.z-landing.z,along=dx*Math.sin(landing.yaw)+dz*Math.cos(landing.yaw);
          const lateral=dx*Math.cos(landing.yaw)-dz*Math.sin(landing.yaw);
          const corner=landingStraight<30, brakingReserve=corner?Math.max(0,(speed**2-(maxSpeed*.55)**2)/24):0;
          if(s.routeValid&&along>=0&&along+size.length+brakingReserve<=landingStraight&&Math.abs(lateral)+size.width*.5<landing.width*.5&&Math.abs(angle(s.yaw-landing.yaw))<.25){
            results.push({target,launchSpeed,along,position:{x:s.x,y:s.y,z:s.z},brakingReserve,section:s.trackPiece});
          }
          break;
        }
      }
    }
    // Require adjacent successful trials so a single lucky touchdown cannot
    // authorise an entire speed interval.
    const runs=[];
    for(const result of results){const run=runs.at(-1);if(run&&result.target-run.at(-1).target<=maxSpeed*.081)run.push(result);else runs.push([result]);}
    const best=runs.sort((a,b)=>b.length-a.length)[0];
    const middle=best?.[Math.floor(best.length/2)];
    const interval=best?.length>=2?{minimum:best[0].launchSpeed,target:middle.launchSpeed,maximum:best.at(-1).launchSpeed,landingStraight,predictedLanding:{...middle.position,section:middle.section,distance:jump.gapLength+middle.along},brakingDistance:middle.brakingReserve,simulated:true}:null;
    cache.set(jump.launch,interval);return interval;
  }
  // Route-relative traffic prediction. Only connected route pieces at the
  // same physical elevation count; crossing roads and bridges are ignored.
  function trafficPlan(nav,self,field,size,look,profile,jump,preference={},commitment=null){
    const s=self.state,path=self.path??nav.locate(s),here=nav.point(path.distance),future=nav.point(path.distance+nav.direction*look),line=profile.at(path.distance+nav.direction*look);
    const leftX=Math.cos(here.yaw),leftZ=-Math.sin(here.yaw),lateral=(s.x-here.x)*leftX+(s.z-here.z)*leftZ,speed=Math.max(0,s.vx*Math.sin(here.yaw)+s.vz*Math.cos(here.yaw));
    const futureX=Math.cos(future.yaw),futureZ=-Math.sin(future.yaw),baseOffset=(line.x-future.x)*futureX+(line.z-future.z)*futureZ;
    const extent=size.width*.5+size.length*.15+.35,left=Math.max(0,Math.min(here.leftWidth??here.width*.5,future.leftWidth??future.width*.5)-extent),right=Math.max(0,Math.min(here.rightWidth??here.width*.5,future.rightWidth??future.width*.5)-extent);
    const nearby=[];
    for(const other of field){
      if(other.id===self.id||!Number.isFinite(other.path?.distance)||other.state.routeValid===false)continue;
      const delta=Math.abs((s.routePiece??-100)-(other.state.routePiece??100));
      if(delta>1&&!(nav.closed&&delta===nav.pieceCount-1))continue;
      if(Math.abs(s.y-other.state.y)>Math.max(1,1.8*s.scale)||Math.abs((s.y-self.roadY)-(other.state.y-other.roadY))>Math.max(1,1.8*s.scale))continue;
      let ahead=(other.path.distance-path.distance)*nav.direction;if(nav.closed){if(ahead>nav.total/2)ahead-=nav.total;else if(ahead< -nav.total/2)ahead+=nav.total;}
      if(ahead< -8||ahead>Math.max(18,Math.min(34,speed*1.5+8)))continue;
      const otherRoad=nav.point(other.path.distance),normalX=Math.cos(otherRoad.yaw),normalZ=-Math.sin(otherRoad.yaw);
      const offset=(other.state.x-otherRoad.x)*normalX+(other.state.z-otherRoad.z)*normalZ,otherSpeed=other.state.vx*Math.sin(otherRoad.yaw)+other.state.vz*Math.cos(otherRoad.yaw);
      if(Math.abs(offset)>here.width*.7+other.width)continue;
      nearby.push({id:other.id,ahead,offset,speed:otherSpeed,width:other.width,length:other.length});
    }
    nearby.sort((a,b)=>a.ahead-b.ahead);
    const lead=nearby.find(o=>o.ahead>0&&Math.abs(o.offset-lateral)<(size.width+o.width)*.5+.5);
    // Reserve enough distance to unwind a full-width pass before take-off.
    const jumpNear=!!jump&&jump.distance<Math.max(36,speed*1.9);
    // Stable per-section/per-lap variation, never per-frame randomness. The
    // first (Professional) driver keeps the exact reference line.
    const progress=path.distance/nav.total*nav.direction+(self.lap??0);
    const variation=clamp(preference.variation??0,0,.25)*Math.sin((preference.seed??0)*2.13+progress*13.71);
    let preferenceOffset=jumpNear?0:clamp((preference.lineBias??0)+variation,-.35,.35);
    if(!lead){
      const passed=nearby.find(o=>o.id===commitment?.lead);
      if(passed&&!jumpNear&&passed.ahead> -size.length*2&&commitment.lane>=-right&&commitment.lane<=left&&nearby.every(o=>o===passed||Math.abs(o.ahead)>size.length*2||Math.abs(o.offset-commitment.lane)>(o.width+size.width)*.5+.4)){
        return {mode:'passing',offset:commitment.lane-baseOffset,speedLimit:Infinity,nearby:nearby.length,lead:passed.id,lane:commitment.lane};
      }
      // A modest defensive position is chosen only while the approaching car
      // is behind, not alongside. The target still obeys both track edges.
      const rear=nearby.find(o=>o.ahead< -size.length*1.5&&o.ahead> -8&&o.speed>speed+.5);
      const defending=rear&&!jumpNear&&preference.defense>0&&!nearby.some(o=>Math.abs(o.ahead)<size.length*1.5);
      if(defending)preferenceOffset+=clamp(rear.offset-lateral,-.42,.42)*preference.defense;
      return {mode:defending?'defending':'line',offset:clamp(preferenceOffset,-right-baseOffset,left-baseOffset),speedLimit:Infinity,nearby:nearby.length,lead:null};
    }
    const separation=(size.width+lead.width)*.5+.55,front=(size.length+lead.length)*.5+.65;
    // Keep the run-up centred for a jump. Following still limits speed when
    // a collision is imminent; a safe launch cannot be forced through a car.
    const bend=Math.abs(angle(future.yaw-here.yaw))/Math.max(1,look);
    const choices=[lead.offset-separation,lead.offset+separation].filter(lane=>lane>=-right&&lane<=left&&nearby.every(o=>{
      if(o.id===lead.id)return true;
      // Check both the present and predicted longitudinal positions so an
      // adjacent car or a rapidly closing car cannot be cut off.
      const closing=o.ahead+(o.speed-speed)*1.1;
      return (o.ahead< -size.length*2&&closing< -size.length*2)||(o.ahead>lead.ahead+size.length*1.5&&closing>lead.ahead+size.length*1.5)||Math.abs(lane-o.offset)>=(size.width+o.width)*.5+.4;
    }));
    let desired=baseOffset,mode='following';
    if(!jumpNear&&bend<(preference.passBend??.14)&&choices.length&&lead.ahead<Math.max(14,speed*.95+front)*(preference.passReach??1)){
      const bias=clamp(preference.passSide??0,-1,1);
      const committedSide=commitment?.lead===lead.id?Math.sign(commitment.lane-lead.offset):0;
      choices.sort((a,b)=>Math.abs(a-lateral)-Math.abs(b-lateral)-(bias*.3+committedSide*.6)*(a-b));desired=choices[0];mode='passing';
    }
    const aligned=Math.abs(lateral-lead.offset)>=separation*.85;
    const headway=front+speed*(jumpNear?.8:mode==='passing'?.3:.55)*(jumpNear?1:clamp(preference.headway??1,.85,1.15));
    const gap=lead.ahead-headway;
    const speedLimit=aligned?Infinity:Math.max(0,lead.speed+Math.max(-5,gap)*1.2);
    return {mode,offset:clamp(desired-baseOffset,-right-baseOffset,left-baseOffset),speedLimit,nearby:nearby.length,lead:lead.id,lane:desired,gap:lead.ahead-front};
  }
  // Initial conservative envelope anchored to the flat-tarmac experiments in
  // tools/vehicle-{,corner-}calibrate.cjs. Other builds/surfaces and banked
  // corners are approximations, not an individually calibrated envelope.
  function prepare(nav,runtime,build,size,settings=DEFAULTS,jumpPlanner=null,world=null){
    const count=Math.max(3,Math.ceil(nav.total/3)),step=nav.total/count,closed=nav.closed;
    const samples=Array.from({length:count+1},(_,i)=>{
      const distance=i*step,p=nav.point(distance),piece=runtime.pieces[p.index];
      return {distance,centre:p,piece,gap:!!piece.isGap,offset:0,width:p.width??8};
    });
    const wrap=i=>closed?(i%count+count)%count:clamp(i,0,count);
    // Projected smoothing minimises discrete path bending across a sequence of
    // corners. Pin samples close to a gap and open ends to the centreline.
    // This is a bounded low-cost approximation, not a global lap-time solver.
    for(let pass=0;pass<48;pass++){
      const positions=samples.map(s=>({x:s.centre.x+Math.cos(s.centre.yaw)*s.offset,z:s.centre.z-Math.sin(s.centre.yaw)*s.offset}));
      const bend=i=>{const a=positions[wrap(i-1)],b=positions[wrap(i)],c=positions[wrap(i+1)];return {x:a.x-2*b.x+c.x,z:a.z-2*b.z+c.z};};
      for(let i=0;i<count;i++){
        const s=samples[i];if((!closed&&(i<2||i>=count-2))||[-2,-1,0,1,2].some(k=>samples[wrap(i+k)].gap)){s.offset=0;continue;}
        const a=bend(i-1),b=bend(i),c=bend(i+1),nx=Math.cos(s.centre.yaw),nz=-Math.sin(s.centre.yaw);
        const gradient=(a.x-2*b.x+c.x)*nx+(a.z-2*b.z+c.z)*nz;
        const margin=size.width*.5+size.length*.15+settings.lineMargin;
        const left=Math.max(0,(s.centre.leftWidth??s.width*.5)-margin),right=Math.max(0,(s.centre.rightWidth??s.width*.5)-margin);
        s.offset=clamp(s.offset-gradient*.045,-right,left);
      }
    }
    // Optional bounded local lap-time optimisation. It uses the actual width,
    // whole-car oriented footprint, surface response, and both braking and
    // acceleration envelopes; junctions near a jump remain pinned. The
    // objective is predictive, so candidates still require physics testing.
    if(settings.lineTime>0){
      const resolved=window.TrackVehicle.resolveBuild(build),point=i=>{const s=samples[wrap(i)];return {x:s.centre.x+Math.cos(s.centre.yaw)*s.offset,z:s.centre.z-Math.sin(s.centre.yaw)*s.offset};};
      function localCost(index){
        const speeds=[],lengths=[];let penalty=0;
        for(let k=-6;k<=6;k++){
          const j=index+k*nav.direction,s=samples[wrap(j)],a=point(j-nav.direction),b=point(j),c=point(j+nav.direction),h1=Math.atan2(b.x-a.x,b.z-a.z),h2=Math.atan2(c.x-b.x,c.z-b.z),ds=Math.max(.1,Math.hypot(c.x-b.x,c.z-b.z));
          const heading=angle(h1+angle(h2-h1)*.5-s.centre.yaw-(nav.direction===-1?Math.PI:0)),extent=size.width*.5*Math.abs(Math.cos(heading))+size.length*.5*Math.abs(Math.sin(heading));
          const edge=s.offset>=0?(s.centre.leftWidth??s.width*.5):(s.centre.rightWidth??s.width*.5);
          if(Math.abs(s.offset)+extent+settings.lineMargin*.35>edge)penalty+=100;
          const material=window.TS2.surfaceType(window.TS2.pieceSurface(s.piece)),response=window.TrackVehicle.tyreResponse(resolved.tyres,material?.id??'tarmac');
          const grip=Math.max(.01,(material?.lateralGrip??1)*response.lateralGrip*resolved.steering.cornering),curvature=Math.abs(angle(h2-h1))/Math.max(.1,(Math.hypot(b.x-a.x,b.z-a.z)+ds)*.5);
          speeds.push(Math.min(nav.topSpeed,Math.sqrt(settings.lateral*Math.pow(grip,settings.gripExponent)/Math.max(.001,curvature))));lengths.push(ds);
        }
        for(let k=speeds.length-2;k>=0;k--)speeds[k]=Math.min(speeds[k],Math.sqrt(speeds[k+1]**2+2*settings.braking*lengths[k]));
        for(let k=1;k<speeds.length;k++)speeds[k]=Math.min(speeds[k],Math.sqrt(speeds[k-1]**2+2*settings.acceleration*lengths[k-1]));
        return penalty+lengths.reduce((sum,d,k)=>sum+d/Math.max(1,speeds[k]),0);
      }
      const passes=Math.max(1,Math.round(settings.lineTime*6));
      for(let pass=0;pass<passes;pass++)for(let n=0;n<count;n++){
        const i=nav.direction===1?n:count-1-n,s=samples[i];if((!closed&&(i<7||i>=count-7))||Array.from({length:7},(_,k)=>samples[wrap(i+k-3)].gap).some(Boolean))continue;
        const margin=size.width*.5+size.length*.15+settings.lineMargin,left=Math.max(0,(s.centre.leftWidth??s.width*.5)-margin),right=Math.max(0,(s.centre.rightWidth??s.width*.5)-margin),start=s.offset,delta=.35*(1-pass/(passes+1));
        let best=start,cost=localCost(i);for(const candidate of [clamp(start-delta,-right,left),clamp(start+delta,-right,left)]){s.offset=candidate;const next=localCost(i);if(next<cost-1e-7){cost=next;best=candidate;}}s.offset=best;
      }
    }
    if(closed)samples[count].offset=samples[0].offset;
    for(const s of samples){s.x=s.centre.x+Math.cos(s.centre.yaw)*s.offset;s.z=s.centre.z-Math.sin(s.centre.yaw)*s.offset;}
    const tyres=window.TrackVehicle.resolveBuild(build).tyres,turning=window.TrackVehicle.resolveBuild(build).steering.cornering;
    for(let i=0;i<count;i++){
      const a=samples[wrap(i-1)],b=samples[i],c=samples[wrap(i+1)],heading1=Math.atan2(b.x-a.x,b.z-a.z),heading2=Math.atan2(c.x-b.x,c.z-b.z);
      const curvature=Math.abs(angle(heading2-heading1))/Math.max(.1,step),surface=window.TS2.surfaceType(window.TS2.pieceSurface(b.piece));
      const response=window.TrackVehicle.tyreResponse(tyres,surface?.id??'tarmac');
      const lateral=(surface?.lateralGrip??1)*response.lateralGrip*turning;
      // The sampled vehicle does not lose corner speed in direct proportion
      // to the raw grip multiplier. Use a tempered approximation pending a
      // larger per-build/surface calibration grid.
      b.curvature=curvature;b.speed=b.gap?nav.topSpeed:Math.min(nav.topSpeed,Math.sqrt(settings.lateral*Math.pow(Math.max(.01,lateral),settings.gripExponent)/Math.max(.001,curvature)));
    }
    samples[count].speed=closed?samples[0].speed:nav.topSpeed;
    // Reuse the shared straight-gap estimate as a constraint
    // at the launch, then propagate it backwards through the approach. This
    // is an initial shared estimate, not a calibrated landing guarantee.
    const jumpConstraints=[];
    if(jumpPlanner)for(let i=0;i<count;i++){
      const s=samples[i];if(s.gap)continue;const jump=nav.nextJump(s.distance,step*1.1);
      if(!jump || jump.distance>step*1.1 || jumpConstraints.some(c=>Math.abs(c.launch-jump.launch)<.01))continue;
      const p=s.centre,probe={x:p.x,y:p.y+.5,z:p.z,vx:0,vz:0,yaw:p.yaw,scale:size.scale,grounded:4,routeValid:true,aiBrakeGrip:1,aiSurfaceDrag:0};
      const plan=jumpPlanner(probe,{distance:s.distance});
      if(!plan){
        const interval=probeElevatedJump(nav,runtime,world,size,jump);
        if(interval){s.speed=Math.min(s.speed,interval.target);jumpConstraints.push({index:i,launch:jump.launch,...interval});}
        continue;
      }
      // The Legacy clearance estimate includes an 18% margin. The optional
      // calibrated adjustment keeps at least a 3.8% margin; the default is
      // unchanged. Physics trials and landing checks must validate any tune.
      const minimum=plan.minimum*settings.jumpScale,desiredTarget=Math.max(minimum,plan.target*settings.jumpScale);
      const dir=nav.direction,lip=nav.point(jump.launch-dir*.1),before=nav.point(jump.launch-dir*2.1),grade=(lip.y-before.y)/2,gravity=window.TrackVehicle.CONFIG.gravity;
      const latestDistance=jump.gapLength+Math.max(1,plan.landingStraight-Math.max(2,size.length*2)),latest=nav.point(jump.launch+dir*latestDistance),denominator=grade*latestDistance-(latest.y-lip.y);
      const estimatedMaximum=!nav.isGap(latest.index)&&denominator>.02?Math.sqrt(gravity*latestDistance*latestDistance/(2*denominator)):null;
      // Do not invent a safe interval when the two approximations disagree.
      let maximum=Number.isFinite(estimatedMaximum)&&estimatedMaximum>=minimum?estimatedMaximum:null;
      let predicted=null;for(let d=jump.gapLength+.2;d<=jump.gapLength+plan.landingStraight;d+=.5){const p=nav.point(jump.launch+dir*d);if(nav.isGap(p.index))continue;const height=lip.y+grade*d-gravity*d*d/(2*desiredTarget*desiredTarget);if(height<=p.y){const vy=grade*desiredTarget-gravity*d/desiredTarget,next=nav.point(jump.launch+dir*(d+1)),landingGrade=next.y-p.y;predicted={distance:d,x:p.x,y:p.y,z:p.z,section:p.index,flightAngle:Math.atan2(vy,desiredTarget),landingAngle:Math.atan2(landingGrade,1),headingError:angle(p.yaw-lip.yaw)};break;}}
      let cornerLimit=null,cornerDistance=null,brakingDistance=null;
      if(predicted)for(let distance=2;distance<=40;distance+=2){
        const along=jump.launch+dir*(predicted.distance+distance),point=nav.point(along),piece=runtime.pieces[point.index];
        if(piece.isGap)break;
        const beforeCorner=nav.point(along-dir),afterCorner=nav.point(along+dir);
        const curvature=Math.abs(angle(afterCorner.yaw-beforeCorner.yaw))/2;
        if(curvature<.005)continue;
        const surface=window.TS2.surfaceType(window.TS2.pieceSurface(piece));
        const response=window.TrackVehicle.tyreResponse(tyres,surface?.id??'tarmac');
        const grip=Math.max(.01,(surface?.lateralGrip??1)*response.lateralGrip*turning);
        const reference=NORMAL_REFERENCE_V1.parameters;
        const bendSpeed=Math.min(nav.topSpeed,Math.sqrt(reference.lateral*grip**reference.gripExponent/curvature));
        const deceleration=reference.braking*clamp((surface?.brakeGrip??1)*response.brakeGrip,.35,1.2);
        const available=Math.max(0,distance-2-size.length),cap=Math.sqrt(bendSpeed**2+2*deceleration*available);
        if(cornerLimit===null||cap<cornerLimit){cornerLimit=cap;cornerDistance=distance;brakingDistance=Math.max(0,(desiredTarget**2-bendSpeed**2)/(2*deceleration));}
      }
      if(cornerLimit!==null&&cornerLimit>=minimum)maximum=Math.min(maximum??Infinity,cornerLimit);
      const constrainedTarget=Math.min(desiredTarget,maximum??Infinity);
      s.speed=Math.min(s.speed,constrainedTarget);
      jumpConstraints.push({index:i,launch:jump.launch,minimum,target:constrainedTarget,maximum,estimatedMaximum,predictedLanding:predicted,landingStraight:plan.landingStraight,cornerLimit,cornerDistance,brakingDistance});
    }
    // Keep gaps disconnected: the existing jump planner owns launch safety.
    for(let pass=0;pass<(closed?8:1);pass++){
      for(let i=count-1;i>=0;i--){const a=samples[nav.direction===1?i:count-i],b=samples[nav.direction===1?i+1:count-i-1];if(!a.gap&&!b.gap)a.speed=Math.min(a.speed,Math.sqrt(b.speed*b.speed+2*settings.braking*step));}
      for(let i=0;i<count;i++){const a=samples[nav.direction===1?i:count-i],b=samples[nav.direction===1?i+1:count-i-1];if(!a.gap&&!b.gap)b.speed=Math.min(b.speed,Math.sqrt(a.speed*a.speed+2*settings.acceleration*step));}
      if(closed){const seam=Math.min(samples[0].speed,samples[count].speed);samples[0].speed=seam;samples[count].speed=seam;}
    }
    for(const constraint of jumpConstraints)constraint.feasible=samples[constraint.index].speed>=constraint.minimum*.98;
    function at(distance){
      distance=closed?((distance%nav.total)+nav.total)%nav.total:clamp(distance,0,nav.total);
      const i=Math.min(count-1,Math.floor(distance/step)),t=(distance-i*step)/step,a=samples[i],b=samples[i+1];
      return {x:a.x+(b.x-a.x)*t,z:a.z+(b.z-a.z)*t,speed:a.speed+(b.speed-a.speed)*t,curvature:a.curvature??0,gap:a.gap||b.gap};
    }
    return {samples,at,step,jumpConstraints};
  }
  function createDriver(nav,index,initial,size,options={}){
    const settings=parameters(options.parameters),base=window.TrackAI.createSafetyDriver(nav,index,initial,size,options);
    // Jump geometry and braking window must not inherit personality speed,
    // brake lateness or look-ahead. The existing jumpScale is an explicit
    // calibration parameter, not a difficulty/personality multiplier.
    const jumpPolicy=Object.freeze({speed:1,brake:1,look:16}),jumpPlanner=(state,position)=>base.planJump(state,position,jumpPolicy);
    let cached=sharedProfiles.get(nav);
    if(!cached){cached=new Map();sharedProfiles.set(nav,cached);}
    const key=JSON.stringify([settings,size.scale,nav.build,nav.speedMultiplier,nav.accelerationMultiplier]);
    const previous=cached.get(key);
    const profile=previous?.world===options.world&&previous?.profile?previous.profile:prepare(nav,options.runtime,nav.build,size,settings,jumpPlanner,options.world);
    if(previous?.profile!==profile)cached.set(key,{world:options.world,profile});
    let trafficPreference=options.trafficPreference;
    let intent=base.intent,steering=0,edgeHold=0,trafficOffset=0,passCommitment=null,launchCap=null,launchHold=0;
    function input(self,field,dt=1/60){
      const old=base.input(self,field,dt),s=self.state,path=self.path??nav.locate(s),style=base.style;
      const here=profile.at(path.distance),speed=Math.hypot(s.vx,s.vz),look=clamp(style.steerLook*.5+speed*settings.lookFactor,3,30),target=profile.at(path.distance+nav.direction*look);
      // Explicit reasons let the workshop and benchmark distinguish traffic,
      // verified jump handling and real safety fallback from normal driving.
      const nextJump=nav.nextJump(path.distance,Math.max(39,speed*2));
      const estimatedJump=jumpPlanner(s,path),upcomingJump=estimatedJump??nextJump;
      const nativeJump=upcomingJump&&profile.jumpConstraints.find(c=>c.feasible&&(estimatedJump||c.simulated)&&Math.abs(c.launch-upcomingJump.launch)<.01);
      const jump=estimatedJump??(nativeJump?.simulated?{...upcomingJump,target:nativeJump.target,minimum:nativeJump.minimum,active:upcomingJump.distance<16}:null);
      const boost=clamp(s.boostLevel??0,0,1);
      if(nativeJump&&jump.distance<=size.length&&s.grounded){
        launchCap=nativeJump.target;launchHold=.24;
      }else launchHold=Math.max(0,launchHold-dt);
      // A short release delay prevents per-frame oscillation between the two
      // controllers at the edge threshold. Any new safety reason still wins.
      edgeHold=base.intent.brakeReason==='edge' ? .05 : Math.max(0,edgeHold-dt);
      const fallbackReason=s.routeValid===false?'unverified route':!s.grounded?'airborne':here.gap&&!nativeJump?'on gap':target.gap&&!nativeJump?'unsupported gap':edgeHold>0?'edge danger':jump?.active&&!nativeJump?'unsupported jump':null;
      if(fallbackReason){
        intent={...base.intent,controller:'legacy fallback',fallbackReason};steering=old.steer;
        if(boost>0&&s.grounded&&launchHold>0&&speed>launchCap+.1){
          const throttle=-clamp((speed-launchCap)*.85,.08,1);
          intent={...intent,throttle,brakeReason:'boosted jump limit'};
          return {...old,throttle,handbrake:false};
        }
        return old;
      }
      const forward=s.vx*Math.sin(s.yaw)+s.vz*Math.cos(s.yaw);
      if(forward<-.5){intent={...base.intent,controller:'legacy fallback',fallbackReason:'reversing'};steering=old.steer;return old;}
      const lateral=s.vx*Math.cos(s.yaw)-s.vz*Math.sin(s.yaw),slip=clamp(Math.abs(lateral)/Math.max(3,Math.abs(forward)),0,1);
      const gripLoss=Math.max(s.frontGripLoss??0,s.rearGripLoss??0),instability=clamp(Math.max((slip-.15)*2,gripLoss*.5),0,1);
      const traffic=field.length>1?trafficPlan(nav,self,field,size,look,profile,nextJump,trafficPreference,passCommitment):{mode:'line',offset:0,speedLimit:Infinity,nearby:0};
      passCommitment=traffic.mode==='passing'?traffic:null;
      const returnRate=nextJump&&nextJump.distance<32?2.4:1.5;
      trafficOffset+=clamp(traffic.offset-trafficOffset,-dt*returnRate,dt*returnRate);
      const targetCentre=nav.point(path.distance+nav.direction*look),aimX=target.x+Math.cos(targetCentre.yaw)*trafficOffset,aimZ=target.z-Math.sin(targetCentre.yaw)*trafficOffset;
      const heading=Math.atan2(aimX-s.x,aimZ-s.z),velocityHeading=speed>3?Math.atan2(s.vx,s.vz):s.yaw;
      const error=angle(heading-s.yaw-.35*angle(velocityHeading-s.yaw)),requested=-clamp(error*style.steer,-1,1);
      steering+=clamp(requested-steering,-dt*3,dt*3);
      const boostGain=(window.TrackBoost?.SPEED_GAIN??.5)*boost;
      const boostedStraight=here.speed>=nav.topSpeed*.98?1+boostGain:1;
      let profileSpeed=here.speed;
      if(settings.exitPreview>0&&(!nextJump||nextJump.distance>35)&&instability<.08){
        const exit=profile.at(path.distance+nav.direction*settings.exitPreview);
        // Advance the throttle only when the road is opening and the speed
        // envelope is rising. Never look through a new braking zone or gap.
        const near=profile.at(path.distance+nav.direction*settings.exitPreview*.5);
        if(!exit.gap&&near.speed>here.speed&&exit.speed>=near.speed&&exit.curvature<=here.curvature){
          profileSpeed+=Math.min(1.25,(near.speed-here.speed)*.7);
        }
      }
      let targetSpeed=Math.min(nav.topSpeed*style.speed*(1+boostGain),profileSpeed*boostedStraight*Math.sqrt(clamp(style.corner,.1,2)))*(1-instability*.18);
      if(nativeJump&&jump.active){const beforeLip=Math.max(0,jump.distance-profile.step),physicalCap=Math.sqrt(nativeJump.target**2+2*NORMAL_REFERENCE_V1.parameters.braking*beforeLip);targetSpeed=Math.min(targetSpeed,physicalCap);}
      if(nativeJump && jump.distance<=profile.step*2)targetSpeed=Math.min(Math.max(targetSpeed,nativeJump.minimum),nativeJump.maximum??Infinity);
      targetSpeed=Math.min(targetSpeed,traffic.speedLimit);
      // Compensate rolling and speed drag, then smoothly regulate speed. The
      // opposing pedal stays off at very low speed, avoiding reverse.
      const engine=window.TrackVehicle.resolveBuild(nav.build).engine,pull=engine.acceleration*(nav.accelerationMultiplier??1);
      const feed=(.7+.012*forward*forward/((nav.speedMultiplier??1)**2))/Math.max(1,pull);
      let throttle=forward<.7?1:clamp(feed+(targetSpeed-forward)*settings.speedGain,-1,1);
      if(throttle>0)throttle*=1-instability*.7;
      if(nativeJump&&jump.active&&boost>0){
        // The pad applies its own push even with the pedal released. Account
        // for it before the lip and brake if it would carry us over the cap.
        const padPush=(window.TrackBoost?.ACCELERATION_GAIN??1)*boost;
        throttle=Math.min(throttle,Math.max(0,throttle-padPush));
        if(forward>targetSpeed+.15)throttle=Math.min(throttle,-clamp((forward-targetSpeed)*.85,.08,1));
      }
      intent={...base.intent,controller:'experimental',mode:traffic.mode,targetSpeed,throttle,steer:steering,handbrake:false,brakeReason:throttle<-.05?(Number.isFinite(traffic.speedLimit)?'traffic':nativeJump?'jump profile':'profile'):null,lookAhead:look,aim:{x:aimX,y:s.y+.25,z:aimZ},aimSection:targetCentre.index,aimKind:traffic.mode==='line'?'racing line':'traffic line',profileSpeed:here.speed,profileCurvature:here.curvature,nativeJump:!!nativeJump,jumpPlan:jump,traffic};
      return {throttle,steer:steering,handbrake:false};
    }
    return {input,reset(s){base.reset(s);steering=0;edgeHold=0;trafficOffset=0;passCommitment=null;launchHold=0;launchCap=null;intent=base.intent;},planCorners:base.planCorners,planJump:jumpPlanner,setPersonality:v=>base.setPersonality(v),setTrafficPreference:v=>{trafficPreference=v;passCommitment=null;},get trafficPreference(){return trafficPreference;},get style(){return base.style;},get intent(){return intent;},profile,parameters:settings};
  }
  window.TrackRacingAI={prepare,createDriver,trafficPlan,raceProfile,DEFAULTS,LIMITS,NORMAL_REFERENCE_V1,RACE_PROFILES,PERSONALITIES,DRIVERS,identifyDriver};
})();
