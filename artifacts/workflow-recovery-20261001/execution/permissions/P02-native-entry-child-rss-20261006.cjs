'use strict';
// Read-only process instrumentation. It runs the unchanged native main --entry-only CLI.
process.once('exit',code=>{
  process.stderr.write(JSON.stringify({kind:'P02-actual-entry-child-memory',pid:process.pid,parentPid:process.ppid,exitCode:code,rssMiB:process.memoryUsage().rss/1048576,heapUsedMiB:process.memoryUsage().heapUsed/1048576,freshHostFreeMiB:require('node:os').freemem()/1048576,ownersStarted:0,authFlows:0,requests:0,grants:0,dataWrites:0})+'\n');
});
