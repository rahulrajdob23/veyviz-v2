const fs=require('node:fs');
const path=require('node:path');
const {pathToFileURL}=require('node:url');
const {chromium}=require(require.resolve('@playwright/test',{paths:[path.resolve('apps/web')]}));
(async()=>{
 const browser=await chromium.launch({headless:true});
 try {
  const page=await browser.newPage();
  await page.goto(pathToFileURL(path.resolve('artifacts/workflow-recovery-20261001/execution/fixtures/synthetic-people-vehicles.mp4')).href);
  await page.waitForFunction(()=>document.querySelector('video')?.readyState>=2,{},{timeout:20000});
  await page.evaluate(async()=>{const video=document.querySelector('video');video.muted=true;await video.play();});
  await page.waitForFunction(()=>document.querySelector('video')?.currentTime>=2,{},{timeout:10000});
  const playback=await page.evaluate(()=>{const v=document.querySelector('video');return{durationSeconds:v.duration,width:v.videoWidth,height:v.videoHeight,currentTime:v.currentTime,decodedFrames:v.getVideoPlaybackQuality().totalVideoFrames,error:v.error?.code??null};});
  await page.evaluate(()=>{const v=document.querySelector('video');v.currentTime=Math.min(v.duration/2,10);});
  await page.waitForFunction(()=>{const v=document.querySelector('video');return!v.seeking&&v.currentTime>=Math.min(v.duration/2,10);},{},{timeout:10000});
  const afterSeek=await page.evaluate(()=>({currentTime:document.querySelector('video').currentTime,decodedFrames:document.querySelector('video').getVideoPlaybackQuality().totalVideoFrames}));
  if(playback.error||playback.decodedFrames<2||!Number.isFinite(playback.durationSeconds))throw Error('Clip failed decoded playback');
  const result={checkedAt:new Date().toISOString(),layer:'Standalone real clip decode; product upload/playback not yet proved',playback,afterSeek};
  fs.writeFileSync('artifacts/workflow-recovery-20261001/execution/fixtures/media-decode.json',JSON.stringify(result,null,2));console.log(JSON.stringify(result,null,2));
 }finally{await browser.close();}
})().catch(e=>{console.log(JSON.stringify({error:e.name,message:e.message.substring(0,150)}));process.exitCode=1;});
