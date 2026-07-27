# Veyviz Mobile v2 - design copy reference

Generated from the Claude Design prototype `Veyviz Mobile v2.dc.html`
(project `4d868f0e-cf19-42cb-85db-144a86cee5db`) on 2026-07-27.

**Why this exists.** The implementation plans paraphrase the design. Agents building
from the plans alone produced screens with the right structure and the wrong words:
the discovery screen read "Sign in to Veyviz" where the design says "Welcome back",
and dropped the subtitle, the placeholder and the footer entirely. Hold this beside
the plan. **The plan governs behaviour and data. This governs wording and layout.**

`{{ name }}` marks a value the prototype binds at runtime - render the real value
there, never the literal token. Copy is reproduced exactly, including capitalisation
and punctuation; where a dash or middot appears, use the escape (`\u2014`,
`\u00B7`), never a hyphen substitute.

## A1 Splash / secure bootstrap

Prototype flag: `isSplash`

- Veyviz
- Securing your session…

## A2 Account discovery

Prototype flag: `isDiscovery`

- Veyviz
- Welcome back
- Enter your email to find the businesses you can access.
- Email or username
- rajan@mehtagroup.com
- 3 tenants found for this login
- {{ w.initials }}
- {{ w.name }}
- {{ w.role }}
- Continue
- Protected by end-to-end encryption

## A3 Password login

Prototype flag: `isLogin`

- Back
- MG
- Mehta Group
- rajan@mehtagroup.com
- Enter your password
- Password
- {{ pwMask }}
- {{ eyeIcon }}
- Forgot password?
- Sign in
- Switch account

## A4 Fingerprint enrolment prompt

Prototype flag: `isEnroll`

- Use fingerprint next time?
- Unlock Veyviz faster on this device. Your password is never stored, and your fingerprint never leaves your phone.
- Faster access to your portfolio
- Password remains your backup, always
- Enable fingerprint
- Not now

## A5 Fingerprint unlock (+ password fallback)

Prototype flag: `isLock`

- Veyviz
- RM
- Rajan Mehta
- Mehta Group · 5 businesses
- Password
- ••••••••
- Sign in
- {{ unlockLabel }}
- Use password instead
- Switch account
- Your fingerprint stays on this device

## B1 Portfolio Home

Prototype flag: `tabHome`

- MG
- Mehta Group
- Business · switch
- Viewing site
- {{ currentSite }}
- Good evening, Rajan
- 3 sites need your attention · everything else is running normally.
- Needs your attention
- 2 urgent
- {{ a.icon }}
- {{ a.tone }}
- {{ a.time }}
- {{ a.title }}
- {{ a.where }}
- {{ a.evIcon }}
- {{ a.evidence }}
- Portfolio status
- {{ m.icon }}
- {{ m.value }}
- {{ m.sub }}
- {{ m.label }}
- Live favorites
- See all
- {{ c.dot }}
- {{ c.state }}
- {{ c.name }}
- {{ c.loc }}
- {{ c.overlay }}
- Recent activity
- {{ r.title }}
- {{ r.loc }}
- {{ r.time }}
- Sites in Mehta Group
- {{ b.icon }}
- {{ b.dot }}{{ b.status }}
- {{ b.name }}
- {{ b.kind }}
- {{ b.online }}

## C1 Live grid

Prototype flag: `tabLiveB`

- Live
- Mehta Group · All businesses · 198 of 210 online
- Search cameras or sites
- {{ site.name }}
- {{ site.count }}
- {{ floor.name }}
- {{ floor.count }}
- {{ zone.name }}
- {{ zone.count }}
- {{ c.dot }}
- {{ c.state }}
- {{ c.name }}
- {{ c.overlay }}

## D1 Alerts list

Prototype flag: `tabAlertsB`

- Alerts
- Operational &amp; Suspicious · 2 critical now
- Filter
- {{ o.label }}
- {{ o.count }}
- {{ o.label }}
- {{ a.thumbIcon }}
- {{ a.sevLabel }}
- {{ a.cat }}
- {{ a.time }}
- {{ a.type }}
- {{ a.where }}
- {{ a.status }}

## F1 Insights / plates

Prototype flag: `tabPlates`

- Number plates
- LNPR · Mehta Group · {{ currentSite }}
- 7 days
- 312
- plate reads · 4 watchlist hits
- ↑ 6% vs last week
- {{ d.day }}
- Search a plate number
- All
- Watchlist
- Unknown
- Known
- {{ v.plate }}
- {{ v.where }}
- {{ v.dir }} · {{ v.time }}
- {{ v.disp }}

## G1 More hub

Prototype flag: `tabMore`

- More
- RM
- Rajan Mehta
- Mehta Group · Owner
- Switch
- {{ m.icon }}
- {{ m.label }}
- {{ m.badge }}
- Sign out
- Veyviz Mobile v2 · 2.0.0 (preview)
- {{ t.icon }}
- {{ t.label }}

## A6 Account / workspace switcher

Prototype flag: `overlaySwitcher`

- Switch tenant
- Each business is a separate tenant with its own login.
- {{ ac.initials }}
- {{ ac.name }}
- {{ ac.role }}
- {{ ac.check }}
- - Add another account

## Scope selector

Prototype flag: `overlaySitePick`

- Switch site
- Sites registered in Mehta Group.
- {{ st.name }}
- {{ st.check }}

## B2 Business overview

Prototype flag: `overlayBusiness`

- Business
- {{ bizName }}
- {{ bizStatus }}
- {{ bizName }}
- {{ bizKind }}
- 2
- Sites
- 1
- Open urgent
- 40
- / 42 online
- Sites
- {{ st.name }}
- {{ st.loc }}
- {{ st.state }} · {{ st.cams }}
- Responsible contact
- PK
- Priya Kulkarni
- Regional Manager · Logistics

## B3 Site overview

Prototype flag: `overlaySite`

- Site
- {{ siteName }}
- 4 cameras live
- {{ siteName }}
- {{ siteLoc }}
- Open live
- Recordings
- 1
- Open incident
- 26
- of 27 online
- 3
- Zones
- Cameras
- {{ c.dot }}
- {{ c.state }}
- {{ c.name }}
- {{ c.loc }}
- {{ c.overlay }}
- Recent events
- {{ r.title }}
- {{ r.loc }}
- {{ r.time }}

## C3 Camera detail

Prototype flag: `overlayCamera`

- Camera
- Loading Dock C
- Live
- Loading Dock C
- Apex Warehouse
- Central Distribution
- Ground floor
- Loading bay
- Status
- Live · healthy
- Last frame
- Just now
- Recent alerts
- {{ a.title }}
- {{ a.tone }}
- {{ a.time }}
- Recordings from this camera
- {{ r.label }}
- {{ r.dur }}
- Open live view

## C2 Fullscreen live

Prototype flag: `overlayFull`

- {{ selCamName }}
- {{ selCamLoc }}
- LIVE
- 2026-07-26 · 21:04:37
- Recordings
- Alerts
- Details

## D2 Alert detail

Prototype flag: `overlayAlert`

- Alert detail
- {{ selTone }}
- Still evidence
- {{ selTime }}
- {{ selTitle }}
- {{ selWhere }}
- {{ selCam }}
- {{ selDesc }}
- Open live
- {{ selSecondary }}

## D3 Evidence viewer

Prototype flag: `overlayEvidence`

- Evidence
- 2026-07-26 · 21:04:37
- Still image
- Play video

## Alert filter sheet

Prototype flag: `overlayFilter`

- Filter
- Clear all
- Narrow the view to a site, floor, or zone.
- Site
- {{ c.label }}
- Floor
- {{ c.label }}
- Zone
- {{ c.label }}
- Clear
- Apply filters

## E1 Recordings list

Prototype flag: `overlayRecordings`

- Recordings
- Today
- 7 days
- 30 days
- {{ r.dur }}
- {{ r.cam }}
- {{ r.loc }}
- {{ r.time }}
- {{ r.avail }}

## F2 Alert insights

Prototype flag: `overlayAnalytics`

- Insights
- {{ anScope }}
- {{ w.label }}
- Updated 4 min ago · Complete
- What changed this week
- Alerts are
- down 18%
- vs the previous 7 days.
- Central Warehouse
- drove most of the activity; everywhere else is steady.
- Review alerts
- View plates
- Alert analytics
- ↓ 18%
- 8
- total · prev 12
- 2
- active now
- {{ d.day }}
- Top contributor:
- Central Warehouse · Loading Bay
- {{ g.cat }}
- {{ g.total }} · prev {{ g.prev }}
- {{ g.trend }}
- {{ t.name }}
- {{ t.count }}
- Open filtered alerts →
- Camera availability
- 94%
- 198 of 210 cameras available
- 1 site needs attention · 12 offline
- Offline ≠ degraded — 3 are paused off-screen, not down.
- By site › floor › zone
- {{ c.name }}
- {{ c.note }}
- {{ c.online }}
- Vehicle activity (LNPR)
- 7 days
- 312
- visits · prev 294
- 186
- unique plates
- 4
- watchlist hits
- By disposition
- {{ d.name }}
- {{ d.count }}
- Entry 168 · Exit 144 · busiest gate:
- Skyline Towers
- Open plate activity →
- Occupancy
- Shown only for sites with an occupancy sensor. Others are hidden, not zero.
- 142
- now · peak 218 · avg 96
- MG Road Store · within safe limit
- People watchlist analytics
- Planned
- Face-match profiles, confirmed matches, score and event-time decision. Needs a dedicated Watchlist mobile contract before it can be wired — matches currently surface inside Alerts.
- Business & region comparison
- Planned
- Site-to-site and portfolio roll-ups need authoritative aggregates from Mobile Experience — the phone must not compute portfolio truth locally.

## F5 LNPR list

Prototype flag: `overlayLnpr`

- Vehicles · LNPR
- Plate activity
- Search a plate number
- All
- Watchlist
- Unknown
- Known
- {{ v.plate }}
- {{ v.where }}
- {{ v.dir }} · {{ v.time }}
- {{ v.disp }}

## F6 Vehicle visit detail

Prototype flag: `overlayLnprDetail`

- Vehicle visit
- {{ selPlate.plate }}
- {{ selPlate.disp }}
- {{ selPlate.dir }} · {{ selPlate.time }}
- {{ selPlate.where }}
- Detected today · matched in 0.4s
- Visit history
- Entry · Main Gate
- Today 21:04
- Exit · Main Gate
- Yesterday 18:22
- Entry · Main Gate
- Yesterday 09:10
- View evidence
- Related alert
- const LIGHT = { '--wall':'#c9ced8','--bg':'#F3F5F9','--surface':'#FFFFFF','--surface2':'#EDF1F7', '--border':'#E4E8F0','--divider':'#EFF2F7','--text':'#151A23','--text2':'#5A6472','--text3':'#8B94A3', '--primary':'#2E5BFF','--primarySoft':'#E9EEFF','--onPrimary':'#FFFFFF', '--healthy':'#0FA968','--healthySoft':'#E2F6ED','--warning':'#D98A05','--warningSoft':'#FBF0D8', '--danger':'#E23D42','--dangerSoft':'#FCE7E7','--intel':'#7A5AF8','--intelSoft':'#EFEAFE', '--shadow':'0 1px 2px rgba(20,30,50,.05), 0 8px 22px rgba(20,30,50,.05)' }; const DARK = { '--wall':'#04060a','--bg':'#0E1218','--surface':'#161B23','--surface2':'#1E242E', '--border':'#28303B','--divider':'#232A34','--text':'#EEF2F8','--text2':'#A4AEBE','--text3':'#6C7688', '--primary':'#5B82FF','--primarySoft':'#182347','--onPrimary':'#FFFFFF', '--healthy':'#2BC47E','--healthySoft':'#10281E','--warning':'#F0B23C','--warningSoft':'#2A2110', '--danger':'#FF5A61','--dangerSoft':'#2C1315','--intel':'#9E86FF','--intelSoft':'#1E1836', '--shadow':'0 1px 2px rgba(0,0,0,.4), 0 10px 30px rgba(0,0,0,.35)' }; const e = React.createElement; function Ico(path, o){ o = o || {}; return e('svg',{width:o.w||20,height:o.w||20,viewBox:'0 0 24 24',fill:o.fill||'none',style:{color:o.c||'currentColor',flex:'none'}}, path); } const P = (d,w,cap)=>e('path',{d,stroke:'currentColor','strokeWidth':w||1.7,'strokeLinecap':cap||'round','strokeLinejoin':'round'}); class Component extends DCLogic { state = { theme:'light', device:'phone', stage:'splash', tab:'home', overlay:null, pwShow:false, lockFallback:false, unlockOk:false, sel:null, selBiz:null, selSiteName:null, selSiteLoc:null, fpEnabled:true, requireAfter:'Immediately', filterSite:'All sites', filterFloor:'All floors', filterZone:'All zones', alertType:'all', currentSite:'All sites', expanded:{'Central Warehouse':true,'Central Warehouse/Ground floor':true,'Central Warehouse/Ground floor/Loading bay':true} }; componentDidMount(){ const p = this.props || {}; if(p.defaultTheme || p.defaultTab) this.setState({theme:p.defaultTheme||this.state.theme, tab:p.defaultTab||this.state.tab}); this.\_t = setTimeout(()=>{ if(this.state.stage==='splash') this.setState({stage:'lock'}); }, 1500); } componentWillUnmount(){ clearTimeout(this.\_t); if(this.\_u) clearTimeout(this.\_u); } go(patch){ this.setState(patch); } doUnlock(){ if(this.state.unlockOk) return; this.setState({unlockOk:true}); this.\_u = setTimeout(()=>this.setState({stage:'app', tab:'home', unlockOk:false}), 900); } dims(){ return {compact:[360,780], phone:[393,820], tablet:[812,1040]}[this.state.device]; } camVisual(kind){ // returns bg gradient, scrim, pill, dot, state label, overlay element const M = { live: { bg:'linear-gradient(135deg,#31424f,#141d26)', scrim:'linear-gradient(180deg,rgba(0,0,0,.05),rgba(0,0,0,.35))', state:'Live', dotC:'#3ad07f' }, recover:{ bg:'linear-gradient(135deg,#3a3320,#1c1810)', scrim:'linear-gradient(180deg,rgba(0,0,0,.1),rgba(0,0,0,.45))', state:'Recovering', dotC:'#f0b23c' }, paused: { bg:'linear-gradient(135deg,#2a2f38,#171b22)', scrim:'linear-gradient(180deg,rgba(0,0,0,.35),rgba(0,0,0,.55))', state:'Paused', dotC:'#9aa4b2' }, down: { bg:'linear-gradient(135deg,#2d2226,#181113)', scrim:'linear-gradient(180deg,rgba(0,0,0,.35),rgba(0,0,0,.6))', state:'Camera unavailable', dotC:'#ff5a61' }, }[kind]; const dot = e('span',{style:{width:6,height:6,borderRadius:'50%',background:M.dotC, boxShadow: kind==='live'?'0 0 6px '+M.dotC:'none'}}); let overlay = null; if(kind==='paused') overlay = e('div',{style:{position:'absolute',inset:0,display:'flex',alignItems:'center',justifyContent:'center'}}, Ico([P('M8 5v14l11-7L8 5Z',1.6)],{w:30,c:'rgba(255,255,255,.85)'})); if(kind==='down') overlay = e('div',{style:{position:'absolute',inset:0,display:'flex',alignItems:'center',justifyContent:'center'}}, Ico([P('M2 2l20 20',1.7),P('M16.7 11.3 21 8.5v9l-2-1.3',1.6),e('path',{d:'M3 6.5A2.5 2.5 0 0 1 5.5 4H14M17 6v2',stroke:'currentColor',strokeWidth:1.6,strokeLinecap:'round'})],{w:28,c:'rgba(255,255,255,.7)'})); if(kind==='recover') overlay = e('div',{style:{position:'absolute',inset:0,display:'flex',alignItems:'center',justifyContent:'center'}}, e('div',{style:{width:22,height:22,borderRadius:'50%',border:'2.5px solid rgba(255,255,255,.3)',borderTopColor:'#fff',animation:'vzspin .9s linear infinite'}})); return { bg:M.bg, scrim:M.scrim, state:M.state, dot, pill: kind==='down'||kind==='paused' ? 'rgba(0,0,0,.55)' : (kind==='recover'?'rgba(240,178,60,.35)':'rgba(0,0,0,.4)'), overlay }; } renderVals(){ const s = this.state; const vars = Object.assign({}, s.theme==='dark' ? DARK : LIGHT); const accent = (this.props && this.props.accent) || vars['--primary']; vars['--primary'] = accent; vars['--primary2'] = accent; const [w,h] = this.dims(); const tablet = s.device==='tablet'; const rootStyle = Object.assign({}, vars, { '--mcols': 2, '--bcols': tablet ? 2 : 1, '--lcols': tablet ? 4 : 2, '--screenr': tablet ? '20px' : '38px', '--safeb': '6px', fontFamily:'Inter, system-ui, sans-serif', background:'var(--wall)', minHeight:'100vh', width:'100%' }); const frameStyle = { width:w+'px', height:h+'px', maxWidth:'94vw', background:'#0a0a0c', borderRadius: tablet?'28px':'46px', padding: tablet?'10px':'11px', boxShadow:'0 30px 80px rgba(15,22,40,.35), 0 4px 14px rgba(15,22,40,.2)', flex:'none' }; const noop = ()=>{}; const btn = (active)=>({border:0,cursor:'pointer',font:'600 12px Inter',padding:'8px 12px',borderRadius:'8px', background: active?'#2E5BFF':'#eef1f7', color: active?'#fff':'#141a24'}); // attention cards const evVid = e('span',{style:{display:'flex',alignItems:'center',gap:6}}, Ico([e('rect',{x:3,y:6,width:14,height:12,rx:2.5,stroke:'currentColor',strokeWidth:1.6}),P('m17 10 4-2.5v9L17 14',1.6)],{w:15})); const evStill = e('span',{style:{display:'flex',alignItems:'center',gap:6}}, Ico([e('rect',{x:3,y:4,width:18,height:16,rx:3,stroke:'currentColor',strokeWidth:1.6}),e('circle',{cx:8.5,cy:9,r:1.8,stroke:'currentColor',strokeWidth:1.4}),P('m5 18 5-5 4 3 3-2 4 4',1.6)],{w:15})); const evNone = e('span',{style:{display:'flex',alignItems:'center',gap:6}}, Ico([e('path',{d:'M2 2l20 20',stroke:'currentColor',strokeWidth:1.6,strokeLinecap:'round'}),e('path',{d:'M3 6.5A2.5 2.5 0 0 1 5.5 4H14',stroke:'currentColor',strokeWidth:1.6})],{w:15})); const icoPerson = Ico([e('circle',{cx:12,cy:8,r:3.4,stroke:'currentColor',strokeWidth:1.7}),P('M5 20c0-3.5 3-6 7-6s7 2.5 7 6',1.7)],{w:22}); const icoWifi = Ico([P('M2 2l20 20',1.6),e('path',{d:'M5 12.5A11 11 0 0 1 9 10M2 8.8a15 15 0 0 1 4-2.6M22 8.8a15 15 0 0 0-8-3.2',stroke:'currentColor',strokeWidth:1.6,strokeLinecap:'round'}),e('path',{d:'M8.5 16a5 5 0 0 1 4.5-1.3',stroke:'currentColor',strokeWidth:1.6,strokeLinecap:'round'}),e('circle',{cx:12,cy:19,r:1.2,fill:'currentColor'})],{w:22}); const icoCar = Ico([P('M5 16 6.5 10.5A2 2 0 0 1 8.4 9h7.2a2 2 0 0 1 1.9 1.5L19 16',1.6),e('rect',{x:3,y:16,width:18,height:4,rx:1.5,stroke:'currentColor',strokeWidth:1.6}),e('circle',{cx:7.5,cy:20,r:1.2,fill:'currentColor'}),e('circle',{cx:16.5,cy:20,r:1.2,fill:'currentColor'})],{w:22}); const attention = [ {tone:'Urgent',accent:'var(--danger)',soft:'var(--dangerSoft)',icon:icoPerson,title:'Person detected after hours',where:'Apex Warehouse · Loading Dock',time:'4 min ago',evidence:'Video + still evidence',evIcon:evVid,kind:'urgent', desc:'Motion classified as a person was detected in a restricted loading area outside operating hours. A short video clip and a still image are available.',secondary:'View video',bg:'linear-gradient(135deg,#3a2a2c,#181113)',camName:'Dock C',camLoc:'Apex Warehouse · Loading Dock'}, {tone:'Attention',accent:'var(--warning)',soft:'var(--warningSoft)',icon:icoWifi,title:'3 cameras went offline',where:'Sunrise Retail · MG Road',time:'22 min ago',evidence:'No live feed available',evIcon:evNone,kind:'warn', desc:'Three cameras at this site stopped reporting. This usually indicates a local network or power issue at the store. No live feed is available until they reconnect.',secondary:'View recording',bg:'linear-gradient(135deg,#33321f,#181810)',camName:'MG Road',camLoc:'Sunrise Retail · MG Road'}, {tone:'Watchlist',accent:'var(--intel)',soft:'var(--intelSoft)',icon:icoCar,title:'Watchlist vehicle at gate',where:'Skyline Towers · Main Gate',time:'12 min ago',evidence:'Still image available',evIcon:evStill,kind:'intel', desc:'A vehicle matching a watchlist entry (KA05 MH 2231) was seen at the main gate. Confidence is high. A still image is attached; live view is available.',secondary:'Vehicle history',bg:'linear-gradient(135deg,#2f2a44,#161326)',camName:'Main Gate',camLoc:'Skyline Towers'}, ].map((a,i)=>Object.assign(a,{onOpen:()=>this.setState({overlay:'alert',sel:i})})); const metrics = [ {value:'198',sub:'/210',label:'Cameras online',accent:'var(--healthy)',soft:'var(--healthySoft)',icon:Ico([P('M2 12a10 10 0 0 1 20 0',1.6),P('M6 12a6 6 0 0 1 12 0',1.6),e('circle',{cx:12,cy:12,r:1.6,fill:'currentColor'})],{w:17}),onTap:()=>this.setState({tab:'live',overlay:null})}, {value:'6',sub:'open',label:'Active alerts',accent:'var(--danger)',soft:'var(--dangerSoft)',icon:Ico([P('M6 9a6 6 0 0 1 12 0c0 5 2 6 2 6H4s2-1 2-6Z',1.6),P('M10 20a2 2 0 0 0 4 0',1.6)],{w:17}),onTap:()=>this.setState({tab:'alerts',overlay:null,alertCat:'all',alertSev:'all'})}, {value:'3',sub:'/23',label:'Sites need attention',accent:'var(--warning)',soft:'var(--warningSoft)',icon:Ico([P('M12 3 2 20h20L12 3Z',1.6),e('path',{d:'M12 10v4',stroke:'currentColor',strokeWidth:1.8,strokeLinecap:'round'}),e('circle',{cx:12,cy:17,r:1,fill:'currentColor'})],{w:17}),onTap:()=>this.setState({tab:'alerts',overlay:null})}, ]; const favData = [['live','Front Entrance','Mehta HQ · Lobby'],['live','Loading Dock C','Apex Warehouse'],['paused','Till Counter','Sunrise · MG Road'],['recover','Main Gate','Skyline Towers']]; const favCams = favData.map(([k,name,loc],i)=>{ const v=this.camVisual(k); return {name,loc,bg:v.bg,scrim:v.scrim,pill:v.pill,dot:v.dot,state:v.state,overlay:v.overlay,onOpen:()=>this.setState({overlay:'full',sel:{camName:name,camLoc:loc,bg:v.bg}})}; }); const gridData = [['live','Loading Dock C','Bay 1'],['live','Aisle 4','Storage'],['down','Cold Storage','Freezer'],['live','Office','Admin'],['recover','Yard Gate','Perimeter'],['paused','Break Room','Staff']]; const liveGrid = gridData.map(([k,name,loc])=>{ const v=this.camVisual(k); return {name,loc,bg:v.bg,scrim:v.scrim,pill:v.pill,dot:v.dot,state:v.state,overlay:v.overlay,onOpen:()=>this.setState({overlay:'full',sel:{camName:name,camLoc:'Apex Warehouse · '+loc,bg:v.bg}})}; }); const treeRaw = [ ['Apex Warehouse',[ ['Ground floor',[['Loading bay',[['live','Loading Dock C'],['live','Aisle 4']]],['Cold storage',[['down','Cold Storage']]]]], ['Level 1',[['Admin office',[['live','Reception'],['paused','Server room']]]]], ]], ['Sunrise Retail — MG Road',[ ['Ground floor',[['Shop floor',[['paused','Till Counter'],['live','Entrance']]],['Stockroom',[['live','Back store']]]]], ]], ['Skyline Towers',[ ['Perimeter',[['Main gate',[['recover','Main Gate'],['live','Boom barrier']]],['North yard',[['live','Yard cam']]]]], ]], ]; const exp = s.expanded || {}; const caret = k => exp[k] ? 'rotate(90deg)' : 'rotate(0deg)'; const liveTree = treeRaw.map(([sName,floors])=>{ const sKey=sName; let sCams=0, sOff=0; const fl = floors.map(([fName,zones])=>{ const fKey=sKey+'/'+fName; const zl = zones.map(([zName,cams])=>{ const zKey=fKey+'/'+zName; const cl = cams.map(([k,n])=>{const v=this.camVisual(k); sCams++; if(k==='down')sOff++; return {name:n,bg:v.bg,scrim:v.scrim,pill:v.pill,dot:v.dot,state:v.state,overlay:v.overlay,onOpen:()=>this.setState({overlay:'full',sel:{camName:n,camLoc:sName+' · '+zName,bg:v.bg}})};}); return {name:zName,key:zKey,open:!!exp[zKey],caret:caret(zKey),count:cams.length+' cams',cams:cl}; }); return {name:fName,key:fKey,open:!!exp[fKey],caret:caret(fKey),count:zl.length+' zones',zones:zl}; }); return {name:sName,key:sKey,open:!!exp[sKey],caret:caret(sKey),count:sCams+' cameras'+(sOff?' · '+sOff+' offline':' · all online'),offTone:sOff?'var(--danger)':'var(--text2)',floors:fl}; }); const recent = [ {title:'Delivery van entered',loc:'Apex Warehouse · Gate',time:'08:14',accent:'var(--primary)',sel:2}, {title:'Motion in restricted zone',loc:'Skyline Towers · Level 3',time:'07:52',accent:'var(--warning)',sel:1}, {title:'Shutter opened on schedule',loc:'Sunrise · Koramangala',time:'07:30',accent:'var(--healthy)',sel:0}, ].map(r=>Object.assign(r,{onOpen:()=>this.setState({overlay:'alert',sel:r.sel})})); const bIco = { retail:Ico([P('M4 9h16l-1-4H5L4 9Z',1.6),P('M5 9v10h14V9',1.6),e('path',{d:'M9 19v-5h6v5',stroke:'currentColor',strokeWidth:1.6})],{w:20}), ware:Ico([P('M3 20V9l9-5 9 5v11',1.6),e('rect',{x:8,y:12,width:8,height:8,stroke:'currentColor',strokeWidth:1.6})],{w:20}), food:Ico([e('path',{d:'M7 3v8M5 3v4a2 2 0 0 0 4 0V3M7 11v10',stroke:'currentColor',strokeWidth:1.6,strokeLinecap:'round'}),e('path',{d:'M17 3c-1.5 0-2.5 2-2.5 5s1 4 2.5 4M17 3v18',stroke:'currentColor',strokeWidth:1.6,strokeLinecap:'round'})],{w:20}), build:Ico([P('M3 21h18M6 21V8l6-4 6 4v13',1.6),e('path',{d:'M10 21v-5h4v5',stroke:'currentColor',strokeWidth:1.6})],{w:20}), home:Ico([P('M4 11 12 4l8 7',1.6),P('M6 10v10h12V10',1.6)],{w:20}), }; // sites registered within the current business (tenant) const businesses = [ {name:'Central Warehouse',kind:'Bhiwandi · Logistics',online:'40 / 42 cameras online',status:'Urgent',accent:'var(--danger)',soft:'var(--dangerSoft)',icon:bIco.ware}, {name:'MG Road Store',kind:'Bengaluru · Retail',online:'22 / 24 cameras online',status:'Attention',accent:'var(--warning)',soft:'var(--warningSoft)',icon:bIco.retail}, {name:'Koramangala Store',kind:'Bengaluru · Retail',online:'18 / 18 cameras online',status:'All clear',accent:'var(--healthy)',soft:'var(--healthySoft)',icon:bIco.retail}, {name:'Indiranagar Kitchen',kind:'Bengaluru · Food',online:'11 / 11 cameras online',status:'All clear',accent:'var(--healthy)',soft:'var(--healthySoft)',icon:bIco.food}, {name:'Whitefield Residence',kind:'Bengaluru · Home · 4 zones',online:'12 / 12 cameras online',status:'All clear',accent:'var(--healthy)',soft:'var(--healthySoft)',icon:bIco.home}, ].map(b=>Object.assign(b,{dot:e('span',{style:{width:6,height:6,borderRadius:'50%',background:b.accent,marginRight:2}}), onOpen:()=>this.setState({overlay:'site',selSiteName:b.name,selSiteLoc:b.kind})})); const siteCheck = e('span',{style:{width:22,height:22,borderRadius:'50%',background:'var(--primary)',display:'flex',alignItems:'center',justifyContent:'center'}}, Ico([P('m5 12 4 4 10-10',2.2)],{w:13,c:'#fff'})); const sites = ['All sites'].concat(businesses.map(b=>b.name)).map(n=>{const active=n===(s.currentSite||'All sites');return {name:n,active,rowBg:active?'var(--primarySoft)':'var(--surface)',rowBorder:active?'var(--primary)':'var(--border)',check:active?siteCheck:e('span',{style:{width:22,height:22}})};}); // alerts: category (Operational / Suspicious) + severity (low/mid/high/critical). Urgent == critical. const sevMap = { critical:{label:'Critical',accent:'var(--danger)',soft:'var(--dangerSoft)'}, high:{label:'High',accent:'#E4632B',soft:'rgba(228,99,43,.16)'}, mid:{label:'Medium',accent:'var(--warning)',soft:'var(--warningSoft)'}, low:{label:'Low',accent:'var(--primary)',soft:'var(--primarySoft)'}, }; const alertsAll = [ {cat:'Suspicious',type:'Person detected after hours',sev:'critical',where:'Apex Warehouse · Loading Dock',time:'4m',status:'New · video + still',bg:'linear-gradient(135deg,#3a2a2c,#181113)',sel:0,ic:icoPerson,tag:null}, {cat:'Suspicious',type:'Perimeter fence breach',sev:'critical',where:'Skyline Towers · North yard',time:'26m',status:'New · still evidence',bg:'linear-gradient(135deg,#3a2a2c,#181113)',sel:2,ic:icoPerson,tag:null}, {cat:'Suspicious',type:'Watchlist vehicle match',sev:'high',where:'Skyline Towers · Main Gate',time:'12m',status:'Needs review',bg:'linear-gradient(135deg,#2f2a44,#161326)',sel:2,ic:icoCar,tag:'Watchlist'}, {cat:'Suspicious',type:'Loitering near entrance',sev:'mid',where:'Olive & Vine · Indiranagar',time:'1h',status:'Auto-resolved',bg:'linear-gradient(135deg,#2f2a44,#161326)',sel:0,ic:icoPerson,tag:null}, {cat:'Operational',type:'Cold storage door held open',sev:'high',where:'Apex Warehouse · Cold storage',time:'8m',status:'New',bg:'linear-gradient(135deg,#23303a,#141d26)',sel:1,ic:icoWifi,tag:null}, {cat:'Operational',type:'Occupancy over safe limit',sev:'mid',where:'Sunrise Retail · MG Road',time:'34m',status:'Acknowledged',bg:'linear-gradient(135deg,#23303a,#141d26)',sel:1,ic:icoPerson,tag:null}, {cat:'Operational',type:'Checkout queue buildup',sev:'low',where:'Sunrise Retail · Koramangala',time:'52m',status:'Monitoring',bg:'linear-gradient(135deg,#23303a,#141d26)',sel:1,ic:icoPerson,tag:null}, {cat:'Operational',type:'Loading bay blocked',sev:'mid',where:'Apex Warehouse · Bay 2',time:'1h',status:'New',bg:'linear-gradient(135deg,#23303a,#141d26)',sel:0,ic:icoCar,tag:null}, ].map(a=>{const sv=sevMap[a.sev];return Object.assign(a,{sevLabel:sv.label,accent:sv.accent,soft:sv.soft,scrim:'linear-gradient(180deg,rgba(0,0,0,.15),rgba(0,0,0,.55))',catTone:a.cat==='Suspicious'?'var(--intel)':'var(--text2)',catSoft:a.cat==='Suspicious'?'var(--intelSoft)':'var(--surface2)',thumbIcon:e('div',{style:{position:'absolute',inset:0,display:'flex',alignItems:'center',justifyContent:'center',color:'rgba(255,255,255,.5)'}},a.ic),onOpen:()=>this.setState({overlay:'alert',sel:a.sel})});}); const alertCat = s.alertCat||'all', alertSev = s.alertSev||'all', alertType = s.alertType||'all'; // dynamic alert-type taxonomy per category (configured in web app; shown dynamically here) const typeTax = {Operational:['Cold storage door held open','Occupancy over safe limit','Checkout queue buildup','Loading bay blocked'],Suspicious:['Person detected after hours','Perimeter fence breach','Watchlist vehicle match','Loitering near entrance']}; const catFiltered = alertsAll.filter(a=>alertCat==='all'||a.cat===alertCat); const typeValid = alertType!=='all' && alertCat!=='all' && typeTax[alertCat] && typeTax[alertCat].indexOf(alertType)>=0; const alertsFiltered = catFiltered.filter(a=>(alertSev==='all'||a.sev===alertSev) && (!typeValid || a.type===alertType)); const catOpts = [['all','All'],['Operational','Operational'],['Suspicious','Suspicious']].map(([k,l])=>({k,label:l,active:alertCat===k,bg:alertCat===k?'var(--primary)':'var(--surface)',color:alertCat===k?'#fff':'var(--text2)',border:alertCat===k?'var(--primary)':'var(--border)'})); const sevCount = k=>catFiltered.filter(a=>a.sev===k).length; const sevOpts = [['all','All',catFiltered.length,'var(--text2)'],['critical','Critical',sevCount('critical'),'var(--danger)'],['high','High',sevCount('high'),'#E4632B'],['mid','Medium',sevCount('mid'),'var(--warning)'],['low','Low',sevCount('low'),'var(--primary)']].map(([k,l,n,c])=>({k,label:l,count:''+n,active:alertSev===k,color:alertSev===k?'#fff':c,bg:alertSev===k?c:'var(--surface)',border:alertSev===k?c:'var(--border)'})); const typeList = alertCat==='all' ? [] : (typeTax[alertCat]||[]); const typeOpts = [{t:'all',label:'All '+(alertCat==='Suspicious'?'suspicious':'operational')+' types'}].concat(typeList.map(t=>({t,label:t}))).map(o=>({t:o.t,label:o.label,active:(alertType===o.t)||(o.t==='all'&&!typeValid),bg:((alertType===o.t)||(o.t==='all'&&!typeValid))?'var(--primary)':'var(--surface)',color:((alertType===o.t)||(o.t==='all'&&!typeValid))?'#fff':'var(--text2)',border:((alertType===o.t)||(o.t==='all'&&!typeValid))?'var(--primary)':'var(--border)'})); const showTypes = alertCat!=='all'; // LNPR (licence-plate recognition) vehicle visits const lnprDisp = {Watchlist:{c:'var(--intel)',s:'var(--intelSoft)'},Unknown:{c:'var(--warning)',s:'var(--warningSoft)'},Known:{c:'var(--healthy)',s:'var(--healthySoft)'}}; const lnprVisits = [ {plate:'KA05 MH 2231',disp:'Watchlist',where:'Skyline Towers · Main Gate',time:'12m',dir:'Entry'}, {plate:'MH12 AB 4409',disp:'Known',where:'Apex Warehouse · Gate',time:'21m',dir:'Entry'}, {plate:'KA01 CJ 7788',disp:'Unknown',where:'Apex Warehouse · Gate',time:'44m',dir:'Exit'}, {plate:'TN09 XZ 1020',disp:'Known',where:'Sunrise · MG Road',time:'1h',dir:'Entry'}, {plate:'KA03 MR 5521',disp:'Unknown',where:'Skyline Towers · Main Gate',time:'2h',dir:'Exit'}, ].map(v=>{const d=lnprDisp[v.disp];return Object.assign(v,{dispC:d.c,dispS:d.s,dirIn:v.dir==='Entry',onOpen:()=>this.setState({overlay:'lnprDetail',selPlate:v})});}); const selPlate = s.selPlate || lnprVisits[0]; const trendVals = [58,42,70,35,50,28,22]; const trend = ['M','T','W','T','F','S','S'].map((day,i)=>({day,h:trendVals[i]+'px',color: i===2?'var(--danger)':'var(--primary)'})); const badge = (n)=> n? e('span',{style:{background:'var(--danger)',color:'#fff',font:'700 11px Inter',borderRadius:'20px',padding:'2px 8px',marginRight:4}}, n) : null; const mIco = { rec:Ico([e('circle',{cx:12,cy:12,r:9,stroke:'currentColor',strokeWidth:1.6}),e('circle',{cx:12,cy:12,r:3.2,fill:'currentColor'})],{w:19}), rep:Ico([P('M6 3h9l3 3v15H6V3Z',1.6),e('path',{d:'M9 12h6M9 16h6M9 8h3',stroke:'currentColor',strokeWidth:1.6,strokeLinecap:'round'})],{w:19}), not:Ico([P('M6 9a6 6 0 0 1 12 0c0 5 2 6 2 6H4s2-1 2-6Z',1.6),P('M10 20a2 2 0 0 0 4 0',1.6)],{w:19}), wl:Ico([e('circle',{cx:12,cy:8,r:3.2,stroke:'currentColor',strokeWidth:1.6}),P('M5 20c0-3.3 3-5.5 7-5.5s7 2.2 7 5.5',1.6)],{w:19}), set:Ico([e('circle',{cx:12,cy:12,r:3,stroke:'currentColor',strokeWidth:1.6}),P('M12 2v3M12 19v3M4.5 4.5l2 2M17.5 17.5l2 2M2 12h3M19 12h3M4.5 19.5l2-2M17.5 6.5l2-2',1.5)],{w:19}), help:Ico([e('circle',{cx:12,cy:12,r:9,stroke:'currentColor',strokeWidth:1.6}),e('path',{d:'M9.5 9.5a2.5 2.5 0 1 1 3.4 2.3c-.7.3-1.4.8-1.4 1.7',stroke:'currentColor',strokeWidth:1.6,strokeLinecap:'round'}),e('circle',{cx:12,cy:17,r:1,fill:'currentColor'})],{w:19}), }; const moreItems = [ {label:'Recordings',icon:mIco.rec,badge:null}, {label:'Reports',icon:mIco.rep,badge:null}, {label:'Notifications',icon:mIco.not,badge:badge('3')}, {label:'Watchlist',icon:mIco.wl,badge:null}, {label:'Settings',icon:mIco.set,badge:null}, {label:'Help & support',icon:mIco.help,badge:null}, ]; const check = e('span',{style:{width:24,height:24,borderRadius:'50%',background:'var(--primary)',display:'flex',alignItems:'center',justifyContent:'center'}}, Ico([P('m5 12 4 4 10-10',2.2)],{w:15,c:'#fff'})); const accounts = [ {name:'Mehta Group',role:'Owner · 5 businesses',initials:'MG',active:true}, {name:'Sunrise Retail Ops',role:'Manager · 12 sites',initials:'SR',active:false}, {name:'Whitefield Residence',role:'Home · Owner',initials:'WR',active:false}, ].map(a=>Object.assign(a,{ bg: a.active?'var(--primarySoft)':'var(--surface)', border: a.active?'var(--primary)':'var(--border)', avBg: a.active?'var(--primary)':'var(--surface2)', avColor: a.active?'#fff':'var(--text2)', check: a.active?check:e('span',{style:{width:24,height:24,borderRadius:'50%',border:'1.5px solid var(--border)'}}), onPick:()=>this.setState({overlay:null, stage:'app', tab:'home'}) })); // tabs const tabDef = [ ['home','Home',[P('M4 11 12 4l8 7',1.7),P('M6 10v10h12V10',1.7)]], ['live','Live',[e('rect',{x:3,y:6,width:14,height:12,rx:2.5,stroke:'currentColor',strokeWidth:1.7}),P('m17 10 4-2.5v9L17 14',1.7)]], ['alerts','Alerts',[P('M6 9a6 6 0 0 1 12 0c0 5 2 6 2 6H4s2-1 2-6Z',1.7),P('M10 20a2 2 0 0 0 4 0',1.7)]], ['plates','Plates',[e('rect',{x:3,y:6,width:18,height:12,rx:2.5,stroke:'currentColor',strokeWidth:1.7}),e('path',{d:'M7 10v4M11 10v4M15 10v4',stroke:'currentColor',strokeWidth:1.7,strokeLinecap:'round'})]], ['more','More',[e('circle',{cx:5,cy:12,r:1.6,fill:'currentColor'}),e('circle',{cx:12,cy:12,r:1.6,fill:'currentColor'}),e('circle',{cx:19,cy:12,r:1.6,fill:'currentColor'})]], ]; const tabs = tabDef.map(([key,label,path])=>{ const active=s.tab===key; const color=active?'var(--primary)':'var(--text3)'; return {label,color,icon:Ico(path,{w:24,c:color}),onTap:()=>this.setState({tab:key,overlay:null})}; }); const sel = (typeof s.sel==='number') ? attention[s.sel] : null; const selBiz = s.selBiz || {name:'Apex Warehouse',kind:'2 sites · Logistics',online:'40 / 42 cameras online',status:'Urgent',accent:'var(--danger)',soft:'var(--dangerSoft)'}; const bizSites = [ {name:'Central Distribution',loc:'Bhiwandi · Maharashtra',state:'1 urgent alert',tone:'var(--danger)',soft:'var(--dangerSoft)',cams:'26 / 27 cameras online'}, {name:'North Depot',loc:'Manesar · Haryana',state:'All clear',tone:'var(--healthy)',soft:'var(--healthySoft)',cams:'14 / 15 cameras online'}, ].map(x=>Object.assign(x,{onOpen:()=>this.setState({overlay:'site',selSiteName:x.name,selSiteLoc:x.loc})})); const siteName = s.selSiteName || 'Central Distribution'; const siteLoc = s.selSiteLoc || 'Bhiwandi · Maharashtra'; const siteHero = this.camVisual('live'); const siteEvents = [ {title:'Person detected after hours',loc:'Loading Dock · Cam Dock C',time:'4m',accent:'var(--danger)'}, {title:'Delivery van entered',loc:'Main Gate',time:'21:04',accent:'var(--primary)'}, {title:'Shift change logged',loc:'Staff Entrance',time:'20:00',accent:'var(--healthy)'}, ]; const siteCams = [['live','Loading Dock C','Bay 1'],['down','Cold Storage','Freezer'],['live','Main Gate','Perimeter'],['recover','Yard','East']].map(([k,n,z])=>{const v=this.camVisual(k);return {name:n,loc:z,bg:v.bg,scrim:v.scrim,pill:v.pill,dot:v.dot,state:v.state,overlay:v.overlay,onOpen:()=>this.setState({overlay:'camera'})};}); const camAlerts = [ {tone:'Urgent',accent:'var(--danger)',soft:'var(--dangerSoft)',title:'Person detected after hours',time:'4m'}, {tone:'Attention',accent:'var(--warning)',soft:'var(--warningSoft)',title:'Motion outside operating hours',time:'2h'}, ]; const camRecordings = [{label:'Continuous · 21:00–22:00',dur:'60 min'},{label:'Motion clip · 21:04',dur:'0:38'},{label:'Continuous · 20:00–21:00',dur:'60 min'}]; const recordings = [ {cam:'Loading Dock C',loc:'Apex · Central Distribution',time:'Today · 21:04',dur:'0:38',avail:'Ready',k:'live'}, {cam:'Main Gate',loc:'Skyline Towers',time:'Today · 20:12',dur:'2:10',avail:'Ready',k:'live'}, {cam:'Till Counter',loc:'Sunrise · MG Road',time:'Today · 18:44',dur:'1:05',avail:'Preparing',k:'paused'}, {cam:'Cold Storage',loc:'Apex · Central Distribution',time:'Yesterday',dur:'—',avail:'Expired',k:'down'}, ].map(r=>{const v=this.camVisual(r.k);return Object.assign(r,{bg:v.bg,scrim:v.scrim,availTone:r.avail==='Ready'?'var(--healthy)':(r.avail==='Preparing'?'var(--warning)':'var(--text3)'),availSoft:r.avail==='Ready'?'var(--healthySoft)':(r.avail==='Preparing'?'var(--warningSoft)':'var(--surface2)')});}); const notifs = [ {title:'Critical · Person detected after hours',where:'Apex Warehouse · Loading Dock',time:'4m',unread:true,accent:'var(--danger)',dest:'alert',sel:0,kind:'Alert'}, {title:'3 cameras went offline',where:'Sunrise Retail · MG Road',time:'22m',unread:true,accent:'var(--warning)',dest:'live',kind:'Camera health'}, {title:'Watchlist vehicle match at gate',where:'Skyline Towers · Main Gate',time:'12m',unread:true,accent:'var(--intel)',dest:'lnpr',kind:'Vehicle'}, {title:'Weekly report is ready',where:'Mehta Group · All businesses',time:'2h',unread:false,accent:'var(--primary)',dest:'reports',kind:'Report'}, {title:'Cameras reconnected',where:'Olive & Vine · Indiranagar',time:'5h',unread:false,accent:'var(--healthy)',dest:'live',kind:'Camera health'}, ].map(n=>Object.assign(n,{dotBg:n.unread?n.accent:'transparent',dotBorder:n.unread?n.accent:'var(--border)',rowBg:n.unread?'var(--surface)':'transparent',onOpen:()=>{if(n.dest==='alert')this.setState({overlay:'alert',sel:n.sel});else if(n.dest==='live')this.setState({overlay:null,tab:'live'});else this.setState({overlay:n.dest});}})); const reports = [ {title:'Weekly security summary',scope:'All businesses · Jul 19–25',status:'Delivered',tone:'var(--healthy)',soft:'var(--healthySoft)'}, {title:'Apex Warehouse incident report',scope:'Central Distribution',status:'Generating',tone:'var(--warning)',soft:'var(--warningSoft)'}, {title:'Vehicle activity · Skyline',scope:'Main Gate · last 30 days',status:'Submitted',tone:'var(--primary)',soft:'var(--primarySoft)'}, {title:'Monthly camera health',scope:'All businesses · June',status:'Delivered',tone:'var(--healthy)',soft:'var(--healthySoft)'}, ]; const requireOpts = ['Immediately','1 min','5 min','15 min'].map(o=>{const active=o===(s.requireAfter||'Immediately');return {label:o,active,bg:active?'var(--primary)':'var(--surface2)',color:active?'#fff':'var(--text2)',border:active?'var(--primary)':'var(--border)',onTap:()=>this.setState({requireAfter:o})};}); const mkChips=(group,vals,cur)=>vals.map(v=>{const active=v===cur;return {label:v,group,active,bg:active?'var(--primary)':'var(--surface)',color:active?'#fff':'var(--text)',border:active?'var(--primary)':'var(--border)'};}); const filterSites = mkChips('site',['All sites','Central Distribution','North Depot','MG Road','Main Gate'],s.filterSite); const filterFloors = mkChips('floor',['All floors','Ground floor','Level 1','Level 2','Rooftop'],s.filterFloor); const filterZones = mkChips('zone',['All zones','Loading bay','Cold storage','Yard','Entrance','Perimeter'],s.filterZone); const filterActive = (s.filterSite!=='All sites') || (s.filterFloor!=='All floors') || (s.filterZone!=='All zones'); return { rootStyle, frameStyle, noop, themeLabel: s.theme==='dark'?'Light':'Dark', toggleTheme:()=>this.setState({theme:s.theme==='dark'?'light':'dark'}), setCompact:()=>this.setState({device:'compact'}), setPhone:()=>this.setState({device:'phone'}), setTablet:()=>this.setState({device:'tablet'}), dev360: btn(s.device==='compact'), dev393: btn(s.device==='phone'), dev800: btn(s.device==='tablet'), jumpDiscovery:()=>this.setState({stage:'discovery',overlay:null}), jumpLock:()=>this.setState({stage:'lock',overlay:null,lockFallback:false,unlockOk:false}), jumpHome:()=>this.setState({stage:'app',tab:'home',overlay:null}), toLogin:()=>this.setState({stage:'login'}), doLogin:()=>this.setState({stage:'enroll'}), enableFinger:()=>this.setState({stage:'app',tab:'home'}), skipFinger:()=>this.setState({stage:'app',tab:'home'}), togglePw:()=>this.setState({pwShow:!s.pwShow}), pwMask: s.pwShow?'portfolio·2026':'••••••••••', eyeIcon: s.pwShow? Ico([e('path',{d:'M2 2l20 20',stroke:'currentColor',strokeWidth:1.6,strokeLinecap:'round'}),P('M6.7 6.8C4.3 8.2 2.5 12 2.5 12s3.5 6.5 9.5 6.5c1.8 0 3.4-.6 4.7-1.4M9.9 4.7A9.7 9.7 0 0 1 12 4.5c6 0 9.5 6.5 9.5 6.5s-.8 1.5-2.2 3',1.6)],{w:18}) : Ico([P('M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z',1.6),e('circle',{cx:12,cy:12,r:3,stroke:'currentColor',strokeWidth:1.6})],{w:18}), doUnlock:()=>this.doUnlock(), useFallback:()=>this.setState({lockFallback:true}), openSwitcher:()=>this.setState({overlay:'switcher'}), closeOverlay:()=>this.setState({overlay:null,sel:null}), signOut:()=>this.setState({stage:'lock',overlay:null,lockFallback:false,unlockOk:false,tab:'home'}), tabAlerts:()=>this.setState({tab:'alerts',overlay:null}), tabLive:()=>this.setState({tab:'live',overlay:null}), // stage booleans isSplash:s.stage==='splash', isDiscovery:s.stage==='discovery', isLogin:s.stage==='login', isEnroll:s.stage==='enroll', isLock:s.stage==='lock', isApp:s.stage==='app', lockFallback:s.lockFallback, lockBiometric:!s.lockFallback, unlockOk:s.unlockOk, unlockPending:!s.unlockOk, unlockLabel: s.unlockOk?'Unlocked':'Touch to unlock', // tab booleans tabHome:s.tab==='home', tabLiveB:s.tab==='live', tabAlertsB:s.tab==='alerts', tabInsights:s.tab==='insights', tabMore:s.tab==='more', // overlays overlaySwitcher:s.overlay==='switcher', overlayAlert:s.overlay==='alert', overlayFull:s.overlay==='full', // data workspaces:[{initials:'MG',name:'Mehta Group',role:'Owner · 5 businesses'},{initials:'SR',name:'Sunrise Retail Ops',role:'Manager · 12 sites'},{initials:'WR',name:'Whitefield Residence',role:'Home · Owner'}], attention, metrics, favCams, liveGrid, recent, businesses, trend, moreItems, accounts, tabs, alertList:alertsFiltered, catOpts, sevOpts, lnprVisits, selPlate, overlayLnpr:s.overlay==='lnpr', overlayLnprDetail:s.overlay==='lnprDetail', openNotifications:()=>this.setState({overlay:'notifications'}), openLnpr:()=>this.setState({overlay:'lnpr'}), backLnpr:()=>this.setState({overlay:'lnpr'}), setAlertCat:(ev)=>this.setState({alertCat:ev.currentTarget.getAttribute('data-k'),alertType:'all'}), setAlertSev:(ev)=>this.setState({alertSev:ev.currentTarget.getAttribute('data-k')}), setAlertType:(ev)=>this.setState({alertType:ev.currentTarget.getAttribute('data-t')}), typeOpts, showTypes, sites, currentSite:s.currentSite||'All sites', openSitePick:()=>this.setState({overlay:'sitepick'}), overlaySitePick:s.overlay==='sitepick', pickSite:(ev)=>this.setState({currentSite:ev.currentTarget.getAttribute('data-s'),overlay:null}), tabPlates:s.tab==='plates', // alert detail selTone: sel?sel.tone:'', selAccent: sel?sel.accent:'', selSoft: sel?sel.soft:'', selBg: (s.overlay==='full'&&s.sel&&s.sel.bg)?s.sel.bg:(sel?sel.bg:'#1a1a1a'), selTitle: sel?sel.title:'', selWhere: sel?sel.where:'', selCam: sel?('Camera: '+sel.camName):'', selTime: sel?('Today · '+sel.time):'', selDesc: sel?sel.desc:'', selSecondary: sel?sel.secondary:'View evidence', selCamName: (s.sel&&s.sel.camName)?s.sel.camName:'', selCamLoc:(s.sel&&s.sel.camLoc)?s.sel.camLoc:'', overlayBusiness:s.overlay==='business', overlaySite:s.overlay==='site', overlayCamera:s.overlay==='camera', overlayEvidence:s.overlay==='evidence', overlayRecordings:s.overlay==='recordings', overlayNotifications:s.overlay==='notifications', overlayReports:s.overlay==='reports', overlaySettings:s.overlay==='settings', bizName:selBiz.name, bizKind:selBiz.kind, bizOnline:selBiz.online, bizStatus:selBiz.status||'All clear', bizAccent:selBiz.accent||'var(--healthy)', bizSoft:selBiz.soft||'var(--healthySoft)', bizSites, siteName, siteLoc, siteHeroBg:siteHero.bg, siteEvents, siteCams, camAlerts, camRecordings, recordings, notifs, reports, requireOpts, requireAfter:s.requireAfter||'Immediately', backBusiness:()=>this.setState({overlay:null}), backSite:()=>this.setState({overlay:'business'}), backCamera:()=>this.setState({overlay:null}), backEvidence:()=>this.setState({overlay:'alert'}), openCamera:()=>this.setState({overlay:'camera'}), openEvidence:()=>this.setState({overlay:'evidence'}), openAlertLive:()=>{const a=(typeof s.sel==='number')?attention[s.sel]:null;this.setState({overlay:'full',sel:a?{camName:a.camName,camLoc:a.camLoc,bg:a.bg}:{camName:'Camera',camLoc:'',bg:'#1a1a1a'}});}, openCameraLive:()=>this.setState({overlay:'full',sel:{camName:'Loading Dock C',camLoc:'Apex · Central Distribution',bg:'linear-gradient(135deg,#31424f,#141d26)'}}), fpEnabled:s.fpEnabled!==false, fpEnabledOff:!(s.fpEnabled!==false), toggleFp:()=>this.setState({fpEnabled:!(s.fpEnabled!==false)}), fpTrack:(s.fpEnabled!==false)?'var(--primary)':'var(--border)', fpKnob:(s.fpEnabled!==false)?'22px':'0px', openRecordings:()=>this.setState({overlay:'recordings'}), onMoreTap:(ev)=>{const label=ev.currentTarget.getAttribute('data-label');const nav={'Recordings':'recordings','Reports':'reports','Notifications':'notifications','Settings':'settings','Help & support':'settings'}[label];if(nav)this.setState({overlay:nav});else this.setState({tab:'insights',overlay:null});}, openFilter:()=>this.setState({overlay:'filter'}), overlayFilter:s.overlay==='filter', openAnalytics:()=>this.setState({overlay:'analytics'}), overlayAnalytics:s.overlay==='analytics', anWinOpts:[['24h','24h'],['7d','7 days'],['30d','30 days']].map(([k,l])=>({k,label:l,active:(s.anWin||'7d')===k,bg:(s.anWin||'7d')===k?'var(--text)':'transparent',color:(s.anWin||'7d')===k?'var(--bg)':'var(--text2)'})), setAnWin:(ev)=>this.setState({anWin:ev.currentTarget.getAttribute('data-k')}), anScope:'Mehta Group · '+(s.currentSite||'All sites'), goPlates:()=>this.setState({tab:'plates',overlay:null}), goAlertsFiltered:()=>this.setState({tab:'alerts',overlay:null,alertCat:'all',alertSev:'all',alertType:'all'}), alertGroups:[ {cat:'Operational', total:4, prev:7, trend:'↓ 43%', trendColor:'var(--healthy)', types:[ {name:'Cold storage door held open', count:2, sc:'var(--warning)', w:'100%'}, {name:'Occupancy over safe limit', count:1, sc:'var(--text2)', w:'50%'}, {name:'Camera tamper detected', count:1, sc:'var(--text2)', w:'50%'}]}, {cat:'Suspicious', total:4, prev:5, trend:'↓ 20%', trendColor:'var(--healthy)', types:[ {name:'Person detected after hours', count:2, sc:'var(--danger)', w:'100%'}, {name:'Perimeter fence breach', count:1, sc:'var(--danger)', w:'50%'}, {name:'Watchlist face match', count:1, sc:'var(--warning)', w:'50%'}]}, ], lnprDisp:[ {name:'Unknown', count:186, w:'100%', c:'var(--text2)'}, {name:'Known / trusted', count:122, w:'66%', c:'var(--healthy)'}, {name:'Watchlist', count:4, w:'6%', c:'var(--intel)'}], camSites:[ {name:'Central Warehouse', online:'40 / 42', dot:'var(--warning)', noteColor:'var(--warning)', note:'Ground › Loading Bay · 2 offline'}, {name:'Skyline Towers', online:'28 / 30', dot:'var(--warning)', noteColor:'var(--warning)', note:'Level 3 › North Yard · 2 offline'}, {name:'MG Road Store', online:'12 / 12', dot:'var(--healthy)', noteColor:'var(--text3)', note:'All zones online'}, {name:'Koramangala Store', online:'18 / 18', dot:'var(--healthy)', noteColor:'var(--text3)', note:'All zones online'}], liveTree, onToggle:(ev)=>{const k=ev.currentTarget.getAttribute('data-key');this.setState(st=>{const e=Object.assign({},st.expanded);e[k]=!e[k];return {expanded:e};});}, filterSites, filterFloors, filterZones, filterActive, onFilterChip:(ev)=>{const g=ev.currentTarget.getAttribute('data-group'),v=ev.currentTarget.getAttribute('data-val');const key={site:'filterSite',floor:'filterFloor',zone:'filterZone'}[g];this.setState({[key]:v});}, clearFilter:()=>this.setState({filterSite:'All sites',filterFloor:'All floors',filterZone:'All zones'}), }; } }

## G2 Notifications

Prototype flag: `overlayNotifications`

- Notifications
- Read all
- {{ n.title }}
- {{ n.where }}
- {{ n.time }}

## G3 Reports

Prototype flag: `overlayReports`

- Reports
- Send a report
- Recent reports
- {{ r.title }}
- {{ r.scope }}
- {{ r.status }}

## G4 Settings

Prototype flag: `overlaySettings`

- Settings
- Appearance
- Theme
- {{ themeLabel }} mode
- Security
- Fingerprint unlock
- Password stays your backup
- Require unlock after
- {{ o.label }}
- General
- Notification preferences
- Clear private cache
- 48 MB
- Privacy &amp; data
- Help &amp; support
- Veyviz Mobile v2 · 2.0.0 (preview build)
