'use strict';
const fs=require('node:fs');
let browser=fs.readFileSync(__dirname+'/lp04-readback-browser.cjs','utf8');
const original="const focusRetained=await dialog.evaluate(node=>node.contains(document.activeElement));";
if(!browser.includes(original))throw Error('Known passive focus capture missing');
browser=browser.replace("await dialog.locator('#lpr-visit-decision-note').fill(note);",`await dialog.evaluate(node=>{
  const describe=element=>({tag:element?.tagName,id:element?.id,role:element?.getAttribute('role'),text:element?.tagName==='BODY'?'[body]':element?.textContent?.slice(0,120),disabled:element?.disabled,inside:node.contains(element)});
  window.lp04FocusEvents=[];
  for(const type of ['focusin','focusout'])document.addEventListener(type,event=>window.lp04FocusEvents.push({type,target:describe(event.target),related:describe(event.relatedTarget)}),true);
});await dialog.locator('#lpr-visit-decision-note').fill(note);`);
browser=browser.replace(original,original+`\n        const focusDiagnostic=await dialog.evaluate(node=>({active:{tag:document.activeElement?.tagName,id:document.activeElement?.id,role:document.activeElement?.getAttribute('role'),text:document.activeElement?.tagName==='BODY'?'[body]':document.activeElement?.textContent?.slice(0,120)},events:window.lp04FocusEvents,dialogTabIndex:node.tabIndex}));`);
browser=browser.replace('decision:fixture.decision,focusRetained});save();','decision:fixture.decision,focusRetained,focusDiagnostic});save();');
fs.writeFileSync(__dirname+'/lp04-focus-diagnostic-browser.cjs',browser);
let driver=fs.readFileSync(__dirname+'/lp04-readback-connected.cjs','utf8').replaceAll('lp04-readback-','lp04-focus-diagnostic-');
fs.writeFileSync(__dirname+'/lp04-focus-diagnostic-connected.cjs',driver);
console.log('NEW passive focus diagnostic; exact original failure oracle retained.');
