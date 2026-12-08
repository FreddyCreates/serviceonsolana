import {createPublicKey,verify,createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {join} from 'node:path';
import {privateDir} from '../wallet/vault.mjs';
const alphabet='123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
function decode58(s){if(typeof s!=='string'||s.length<32||s.length>44)throw Error('Invalid wallet');let n=0n;for(const c of s){const i=alphabet.indexOf(c);if(i<0)throw Error('Invalid wallet');n=n*58n+BigInt(i);}const h=n.toString(16),tail=n?Buffer.from(h.padStart(h.length+(h.length%2),'0'),'hex'):Buffer.alloc(0),b=Buffer.concat([Buffer.alloc(s.match(/^1*/)[0].length),tail]);if(b.length!==32)throw Error('Invalid wallet');return b;}
const bounded=(s,min,max)=>typeof s==='string'&&s.trim()===s&&s.length>=min&&s.length<=max&&!/[\u0000-\u001f\u007f]/.test(s);
export function canonicalIdea(idea,domain,now=Date.now()){
 if(!idea||!bounded(domain,1,128)||!bounded(idea.author,32,44)||!bounded(idea.market,1,120)||!bounded(idea.thesis,10,500)||!['perps','prediction'].includes(idea.kind)||!(idea.kind==='perps'?['long','short']:['yes','no']).includes(idea.side)||!['mainnet-beta','devnet'].includes(idea.network)||!Number.isSafeInteger(idea.createdAt)||Math.abs(idea.createdAt-now)>300000||!/^[a-f0-9]{32}$/.test(idea.nonce))throw Error('Invalid or expired idea');
 decode58(idea.author);
 return JSON.stringify(['services/social-idea/v1',domain,idea.author,idea.network,idea.kind,idea.market,idea.side,idea.thesis,idea.createdAt,idea.nonce]);
}
export function verifyIdea(idea,signature,domain,now){
 const payload=canonicalIdea(idea,domain,now);
 if(typeof signature!=='string'||!/^[A-Za-z0-9+/]{86}==$/.test(signature))throw Error('Invalid signature');
 const bytes=Buffer.from(signature,'base64');if(bytes.length!==64)throw Error('Invalid signature');
 const key=createPublicKey({key:Buffer.concat([Buffer.from('302a300506032b6570032100','hex'),decode58(idea.author)]),format:'der',type:'spki'});
 if(!verify(null,Buffer.from(payload),key,bytes))throw Error('Signature does not match author');
 const id=createHash('sha256').update(payload).digest('hex');
 return {id,author:idea.author,network:idea.network,kind:idea.kind,market:idea.market,side:idea.side,thesis:idea.thesis,createdAt:idea.createdAt,nonce:idea.nonce,signature,domain,classification:'signed-idea-not-trade'};
}
export function openSocial(root,domain){
 const db=new DatabaseSync(join(privateDir(root),'social.sqlite'));
 db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=3000; CREATE TABLE IF NOT EXISTS ideas (id TEXT PRIMARY KEY, author TEXT NOT NULL, nonce TEXT NOT NULL, created INTEGER NOT NULL, body TEXT NOT NULL, UNIQUE(author,nonce)); CREATE INDEX IF NOT EXISTS recent ON ideas(created DESC);');
 const insert=db.prepare('INSERT OR IGNORE INTO ideas VALUES (?,?,?,?,?)'),get=db.prepare('SELECT body FROM ideas WHERE id=?'),recent=db.prepare('SELECT body FROM ideas ORDER BY created DESC,id DESC LIMIT ?'),byAuthor=db.prepare('SELECT body FROM ideas WHERE author=? ORDER BY created DESC,id DESC LIMIT ?');
 return {
  publish(idea,signature,now=Date.now()){
   const row=verifyIdea(idea,signature,domain,now),existing=get.get(row.id);
   if(existing)return JSON.parse(existing.body);
   const count=db.prepare('SELECT count(*) AS n FROM ideas WHERE author=? AND created>?').get(row.author,now-3600000).n;
   if(count>=12)throw Error('Author rate limit');
   if(db.prepare('SELECT count(*) AS n FROM ideas').get().n>=100000)throw Error('Social store capacity reached');
   const result=insert.run(row.id,row.author,row.nonce,row.createdAt,JSON.stringify(row));
   if(result.changes!==1)throw Error('Nonce already used');return row;
  },
  feed(author){if(author)decode58(author);return (author?byAuthor.all(author,50):recent.all(50)).map(x=>JSON.parse(x.body));},
  close(){db.close();}
 };
}
