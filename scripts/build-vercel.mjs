import {mkdirSync,copyFileSync} from 'node:fs';
import {build} from 'esbuild';
mkdirSync('public',{recursive:true});
for(const n of ['index.html','app.js','style.css','trade.css','trade.js','paths.html','paths.js','coffer.html','coffer.css','wallet.html','arena.html','workspace.css','workspace.js','assets.html','app.webmanifest','app-icon.svg','predict-portable.css','predict-share-card.png','predict-demo-sol-card.jpg'])copyFileSync('storefront/'+n,'public/'+n);
copyFileSync('storefront/trade.html','public/social.html');
copyFileSync('storefront/index.html','public/services.html');
copyFileSync('storefront/coffer.html','public/index.html');
for(const [entry,out] of [['coffer-entry.mjs','coffer.bundle.js'],['path-wallet-entry.mjs','path-wallet.bundle.js'],['wallet-entry.mjs','wallet.bundle.js'],['arena-entry.mjs','arena.bundle.js'],['asset-chart.mjs','asset-chart.bundle.js']])await build({entryPoints:['storefront/'+entry],bundle:true,platform:'browser',format:'esm',outfile:'public/'+out});