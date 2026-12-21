'use strict';
const fs=require('node:fs');
const path=require('node:path');
const root=path.join(__dirname,'..');
const base='https://raw.githubusercontent.com/iran-market/iran-market.github.io/main/data/';
const requests={
 'data/markets.json':'https://api.coingecko.com/api/v3/simple/price?ids=bitcoin,ethereum,tether,solana&vs_currencies=usd&include_24hr_change=true&include_last_updated_at=true',
 'data/iran-markets.json':base+'popular.json',
 'data/tgju-currencies.json':'https://call1.tgju.org/ajax.json?rev='+Date.now(),
 'data/history/USD_IRR_FREE.json':base+'history/USD_IRR_FREE.json',
 'data/history/GOLD_18K_IRR.json':base+'history/GOLD_18K_IRR.json'
};
for(const coin of ['bitcoin','ethereum','tether','solana'])requests['data/chart/'+coin+'.json']='https://api.coingecko.com/api/v3/coins/'+coin+'/market_chart?vs_currency=usd&days=7';
async function main(){
 for(const [file,url] of Object.entries(requests)){
  try{
   const response=await fetch(url,{headers:{accept:'application/json','user-agent':'NabzBazar-GitHubPages/2.1'},signal:AbortSignal.timeout(15000)});
   if(!response.ok)throw new Error('HTTP '+response.status);
   const data=await response.json();
   const target=path.join(root,file);fs.mkdirSync(path.dirname(target),{recursive:true});
   fs.writeFileSync(target,JSON.stringify(data)+'\n');
   console.log('Updated '+file);
  }catch(error){
   if(fs.existsSync(path.join(root,file))){console.warn('Keeping previous '+file+': '+error.message);continue;}
   console.warn('No previous snapshot for '+file+': '+error.message);
  }
 }
}
main().catch(error=>{console.error(error);process.exitCode=1});
