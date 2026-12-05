/* Local championship progress and personal records. Pack snapshots are never edited. */
(function(){
  'use strict';
  const KEY='trackshift.championship.v1',POINTS=[10,8,6,5,4,3,2,1];
  const UPGRADE_COSTS=Object.freeze([120,260]);
  const REPAIR_COST=5;
  const {MAX_HEALTH}=window.TrackVehicle;
  const reward=rank=>150+(rank===1?30:rank===2?20:rank===3?10:0);
  const validTime=value=>Number.isFinite(value) && value>=0;
  const validHealth=value=>Number.isFinite(value) && value>=0 && value<=MAX_HEALTH;
  const playerHealth=active=>active?.playerHealth??active?.results.at(-1)?.finishers.find(item=>item.player)?.health??MAX_HEALTH;
  const betweenRounds=active=>!!active && active.results.length>0 && active.results.length<active.pack.tracks.length;
  function rivalHealth(active){
    const finishers=active.results.at(-1)?.finishers??[];
    return Object.fromEntries(finishers.filter(item=>item.driverId && validHealth(item.health)).map(item=>[item.driverId,item.health]));
  }
  const repairCost=points=>points>0?Math.max(1,Math.ceil(points*REPAIR_COST-1e-9)):0;
  function repairQuote(active,points){
    const health=playerHealth(active),missing=MAX_HEALTH-health,credits=active?.credits??0;
    const maxPoints=credits>=repairCost(missing)?Math.ceil(missing):Math.floor(credits/REPAIR_COST);
    const restored=Math.min(missing,points??maxPoints);
    return {health,maxPoints,restored,cost:repairCost(restored),newHealth:Math.min(MAX_HEALTH,health+restored)};
  }
  const validBody=body=>Object.hasOwn(window.TrackDrive.CAR_BODIES,body)||window.TrackCarBodies.isBodyId(body);
  const defaultRoster=count=>Array.from({length:count},(_,index)=>index);
  function validateRoster(value,count){
    if(value===undefined)return defaultRoster(count);
    if(!Array.isArray(value)||value.length!==count||new Set(value).size!==count||value.some(index=>!Number.isInteger(index)||index<0||index>=window.TrackRacingAI.DRIVERS.length))throw Error('Invalid championship driver roster.');
    return value.slice();
  }
  function options(value){
    if(!value || !Number.isInteger(value.opponents) || value.opponents<1 || value.opponents>7 || !['easy','normal','hard'].includes(value.difficulty) || ![1,3,5].includes(value.laps) || !['normal','reverse','random'].includes(value.direction))throw Error('Invalid championship race settings.');
    const lighting=value.lighting??'default',environment=value.environment??'default';
    if(!['default','day','night','random'].includes(lighting) || !['default','random',...window.TS2.ENVIRONMENTS].includes(environment))throw Error('Invalid championship appearance settings.');
    return {opponents:value.opponents,difficulty:value.difficulty,laps:value.laps,direction:value.direction,lighting,environment};
  }
  function racePlan(pack,settings,random=Math.random){
    const pick=choices=>choices[Math.floor(random()*choices.length)];
    return pack.tracks.map(track=>({
      direction:settings.direction==='random'?pick(['normal','reverse']):settings.direction,
      lighting:settings.lighting==='random'?(random()<.25?'night':'day'):settings.lighting==='default'?'day':settings.lighting,
      environment:settings.environment==='random'?pick(window.TS2.ENVIRONMENTS):settings.environment==='default'?window.TS2.parse(track.code).settings.environment:settings.environment
    }));
  }
  function validatePlan(value,pack,settings){
    // Championships saved before race plans existed always used fixed day,
    // Grasslands and a fixed direction. Keep them readable without rerolling.
    if(value===undefined){
      if(settings.direction==='random'||settings.lighting==='random'||settings.environment==='random')throw Error('Random championship race choices are missing.');
      return racePlan(pack,settings);
    }
    if(!Array.isArray(value)||value.length!==pack.tracks.length)throw Error('Invalid championship race plan.');
    return value.map(item=>{if(!item || !['normal','reverse'].includes(item.direction) || !['day','night'].includes(item.lighting) || !window.TS2.ENVIRONMENTS.includes(item.environment))throw Error('Invalid championship race choice.');return {direction:item.direction,lighting:item.lighting,environment:item.environment};});
  }
  function result(value,field){
    if(!value || !['lap','sprint'].includes(value.mode) || !Array.isArray(value.finishers) || value.finishers.length!==field || !Array.isArray(value.laps) || value.laps.some(t=>!validTime(t)))throw Error('Invalid championship result.');
    const names=new Set();let players=0;
    const finishers=value.finishers.map(item=>{
      if(!item || typeof item.name!=='string' || !item.name || !Number.isInteger(item.rank) || item.rank<1 || item.rank>field || !validTime(item.time))throw Error('Invalid championship finisher.');
      const identity=item.player?null:window.TrackRacingAI.identifyDriver(item.driverId,item.name);
      const name=identity?.name??item.name;
      if(names.has(name))throw Error('Duplicate championship finisher.');
      names.add(name);if(item.player)players++;
      const {body,colour,paint}=item.appearance??{},colours=window.TrackCarBodies.paintOverrides(paint);
      const appearance=validBody(body)&&window.TrackCarBodies.isPaintColour(colour)?{body,colour,...(Object.keys(colours).length?{paint:colours}:{})}:null;
      const hasHealth=validHealth(item.health);
      return {name,rank:item.rank,time:item.time,player:!!item.player,...(identity?{driverId:identity.id}:{}),...(appearance?{appearance}:{}),...(hasHealth?{health:item.health}:{})};
    });
    if(players!==1 || !finishers.some(item=>item.player && item.name==='You'))throw Error('Championship result has no player.');
    return {mode:value.mode,finishers,laps:value.laps.slice()};
  }
  function standings(active){
    if(!active)return [];
    const rows=new Map();
    for(const race of active.results)for(const item of race.finishers){
      const key=item.driverId??item.name;
      if(!rows.has(key))rows.set(key,{name:item.name,player:item.player,points:0,wins:0,time:0});
      const row=rows.get(key);row.points+=POINTS[item.rank-1]??0;row.wins+=Number(item.rank===1);row.time+=item.time;
      if(item.appearance)row.appearance=item.appearance;
    }
    return [...rows.values()].sort((a,b)=>b.points-a.points || b.wins-a.wins || a.time-b.time || a.name.localeCompare(b.name));
  }
  function restoreRivalLiveries(saved,results,roster){
    const firstAppearance=new Map();
    for(const {finishers} of results)for(const {driverId,appearance} of finishers){
      if(driverId&&appearance&&!firstAppearance.has(driverId))firstAppearance.set(driverId,appearance);
    }
    const liveries={};
    for(const index of roster){
      const {id}=window.TrackRacingAI.DRIVERS[index],entry=saved?.[id];
      if(window.TrackCarBodies.isPaintColour(entry?.colour)){
        liveries[id]={colour:entry.colour,paint:window.TrackCarBodies.paintOverrides(entry.paint),...(validBody(entry.body)?{body:entry.body}:{})};
      }else if(firstAppearance.has(id))liveries[id]=firstAppearance.get(id);
    }
    return liveries;
  }
  function bestKey(track,settings,mode){return JSON.stringify([track.code,track.options,mode,mode==='lap'?settings.laps:1,settings.direction]);}
  function createStore(storage,config={}){
    const random=config.random??Math.random;
    function available(){if(!storage)throw Error('Browser storage is unavailable. Championship progress cannot be saved.');return storage;}
    function validate(raw){
      if(!raw || raw.version!==1 || !Array.isArray(raw.bests))throw Error('Championship save is not recognised.');
      const bests=raw.bests.map(b=>{if(!b || typeof b.key!=='string' || !validTime(b.race) || !(b.lap===null || validTime(b.lap)))throw Error('Invalid personal-best record.');return {key:b.key,race:b.race,lap:b.lap};});
      if(raw.active===null)return {version:1,active:null,bests};
      const a=raw.active;if(!a || !Array.isArray(a.results))throw Error('Invalid championship progress.');
      const pack=window.TrackPacks.validate(a.pack),settings=options(a.settings);
      if(a.results.length>pack.tracks.length)throw Error('Too many championship results.');
      const results=a.results.map(r=>result(r,settings.opponents+1)),races=validatePlan(a.races,pack,settings);
      // Earlier championship saves predate credits. Credit completed races
      // once on read; the next save persists the migrated balance.
      const credits=a.credits===undefined?results.reduce((sum,r)=>sum+reward(r.finishers.find(f=>f.player).rank),0):a.credits;
      const upgrades=a.upgrades??{engine:0,tyres:0};
      if(!Number.isSafeInteger(credits)||credits<0 || !upgrades || !['engine','tyres'].every(key=>Number.isInteger(upgrades[key])&&upgrades[key]>=0&&upgrades[key]<=2))throw Error('Invalid championship upgrade progress.');
      const aiBuild=window.TrackVehicle.resolveBuild(a.aiBuild??'balanced').selection;
      const roster=validateRoster(a.roster,settings.opponents);
      const rivalLiveries=restoreRivalLiveries(a.rivalLiveries,results,roster);
      if(a.playerHealth!==undefined && !validHealth(a.playerHealth))throw Error('Invalid championship vehicle health.');
      return {version:1,active:{pack,settings,results,races,aiBuild,roster,rivalLiveries,playerHealth:playerHealth({playerHealth:a.playerHealth,results}),credits,upgrades:{engine:upgrades.engine,tyres:upgrades.tyres}},bests};
    }
    function read(){const raw=available().getItem(KEY);if(raw===null)return {version:1,active:null,bests:[]};try{return validate(JSON.parse(raw));}catch(error){throw Error('Could not read championship progress: '+error.message);}}
    function write(state){const text=JSON.stringify(state);available().setItem(KEY,text);return JSON.parse(text);}
    function start(state,pack,settings){
      if(state.active && state.active.results.length<state.active.pack.tracks.length)throw Error('Continue or discard the current championship first.');
      const snapshot=window.TrackPacks.validate(pack),resolved=options(settings),aiBuild=window.TrackVehicle.resolveBuild(settings.aiBuild??'balanced').selection;
      const roster=defaultRoster(resolved.opponents);
      // Eight permanent drivers share seven places in a full player grid.
      // Change the last seat only. Keep the selection for all rounds.
      if(roster.length===7&&Math.random()<.5)roster[6]=7;
      const active={pack:snapshot,settings:resolved,results:[],races:racePlan(snapshot,resolved,random),aiBuild,roster,rivalLiveries:{},playerHealth:MAX_HEALTH,credits:0,upgrades:{engine:0,tyres:0}};return write({...state,active});
    }
    function saveRivalLiveries(state,opponents){
      const active=state.active,rivalLiveries={};
      for(const {identity:{id},car:{appearance}} of opponents){
        rivalLiveries[id]={colour:appearance.colour,paint:window.TrackCarBodies.paintOverrides(appearance.paint)};
      }
      if(JSON.stringify(active.rivalLiveries)===JSON.stringify(rivalLiveries))return state;
      return write({...state,active:{...active,rivalLiveries}});
    }
    function finish(state,entry){
      const active=state.active,index=active?.results.length;
      if(!active || index>=active.pack.tracks.length)throw Error('There is no unfinished championship race.');
      const race=result(entry,active.settings.opponents+1),player=race.finishers.find(item=>item.player),key=bestKey(active.pack.tracks[index],{...active.settings,direction:active.races[index].direction},race.mode);
      const lap=race.mode==='lap' && race.laps.length?Math.min(...race.laps):null,previous=state.bests.find(item=>item.key===key);
      const best={key,race:previous?Math.min(previous.race,player.time):player.time,lap:lap===null?(previous?.lap??null):previous?.lap==null?lap:Math.min(previous.lap,lap)};
      return write({version:1,active:{...active,playerHealth:player.health??playerHealth(active),credits:(active.credits??0)+reward(player.rank),results:[...active.results,race]},bests:[...state.bests.filter(item=>item.key!==key),best]});
    }
    function purchase(state,kind){
      const active=state.active;if(!active || !['engine','tyres'].includes(kind))throw Error('Choose an available championship upgrade.');
      if(!betweenRounds(active))throw Error('Upgrades are available between championship races.');
      if(window.TrackPacks.raceRules(active.pack,active.results.length).upgrades===false)throw Error('The next race uses factory equipment.');
      const upgrades=active.upgrades??{engine:0,tyres:0},stage=upgrades[kind],price=UPGRADE_COSTS[stage];
      if(price===undefined)throw Error('This component is already at the maximum stage.');
      if(active.credits<price)throw Error('Not enough championship credits.');
      return write({...state,active:{...active,credits:active.credits-price,upgrades:{...upgrades,[kind]:stage+1}}});
    }
    function repair(state,points){
      const active=state.active;
      if(!betweenRounds(active))throw Error('Repairs are available between championship races.');
      if(!Number.isInteger(points) || points<1)throw Error('Choose a repair amount.');
      const quote=repairQuote(active,points);
      if(!quote.cost)throw Error('Vehicle health is already full.');
      if(quote.cost>active.credits)throw Error('Not enough championship credits.');
      return write({...state,active:{...active,playerHealth:quote.newHealth,credits:active.credits-quote.cost}});
    }
    function discard(state){return write({...state,active:null});}
    return {read,start,saveRivalLiveries,finish,purchase,repair,discard};
  }
  window.TrackChampionship={createStore,standings,bestKey,POINTS,UPGRADE_COSTS,REPAIR_COST,reward,playerHealth,rivalHealth,betweenRounds,repairQuote};
})();
