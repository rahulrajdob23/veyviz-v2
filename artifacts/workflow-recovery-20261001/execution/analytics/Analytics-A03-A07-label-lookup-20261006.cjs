const fs=require('fs'),j=JSON.parse(fs.readFileSync('apps/web/i18n/messages/en.json'));console.log(JSON.stringify({layout:j.layout?.topBar,common:j.common?.topBar}));
