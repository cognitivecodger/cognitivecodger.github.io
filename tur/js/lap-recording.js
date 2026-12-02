/* Optional, bounded Time Trial telemetry. Never changes vehicle inputs. */
(function(){
  'use strict';
  function create({trackCode,trackSettings=null,direction,build,scale,trackName,specials=false,upgrades=null,navigator}){
    const samples=[],interval=.1,limit=36000,recoveryLaps={};let clock=0,since=0,previous=null,truncated=false,recoveries=0,currentLap=1;
    function step(state,input,trial,dt){
      if(!trial?.running||!Number.isFinite(dt)||dt<=0)return;
      currentLap=trial.completed+1;clock+=dt;since+=dt;if(since+1e-9<interval)return;since=Math.max(0,since-interval);
      if(samples.length>=limit){truncated=true;return;}
      const speed=Math.hypot(state.vx,state.vz),path=navigator.locate(state),acceleration=previous?(speed-previous.speed)/Math.max(.001,clock-previous.clock):null;
      samples.push({t:clock,lap:trial.completed+1,lapTime:trial.elapsed,x:state.x,y:state.y,z:state.z,yaw:state.yaw,yawRate:state.yawRate,steeringAngle:state.steering,wheelSlip:state.wheelSlip,frontGripLoss:state.frontGripLoss,rearGripLoss:state.rearGripLoss,wallContacts:state.collisions,vx:state.vx,vy:state.vy,vz:state.vz,speed,acceleration,routeDistance:path.distance,section:state.routePiece+1,routeValid:state.routeValid,grounded:state.grounded,
        throttle:input.throttle??0,steer:input.steer??0,brake:state.brakeDemand??0,handbrake:!!input.handbrake});
      previous={speed,clock};
    }
    function snapshot(trial){return {format:'TUR human lap telemetry',version:1,trackCode,trackSettings:trackSettings?{...trackSettings}:null,direction,build:{...build},scale,trackName,specials:!!specials,upgrades:{engine:upgrades?.engine??0,tyres:upgrades?.tyres??0},lapTimes:Array.from(trial?.lapTimes??[]),recoveries,recoveryLaps:{...recoveryLaps},truncated,samples:samples.slice()};}
    return {step,snapshot,recover(){recoveries++;recoveryLaps[currentLap]=(recoveryLaps[currentLap]??0)+1;previous=null;},get count(){return samples.length;}};
  }
  window.TrackLapRecording={create};
})();
