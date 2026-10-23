'use strict';
const path=require('node:path');
module.exports={testDir:__dirname,testMatch:'R08-web-parity.spec.ts',timeout:90000,workers:1,retries:0,reporter:'line',tsconfig:path.resolve(__dirname,'../../../../apps/web/tsconfig.json'),outputDir:process.env.R08_PLAYWRIGHT_OUTPUT,use:{baseURL:process.env.E2E_WEB_BASE_URL,headless:true,viewport:{width:1440,height:1000},screenshot:'only-on-failure',trace:'retain-on-failure'}};
