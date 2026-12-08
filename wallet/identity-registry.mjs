import {join,resolve} from 'node:path';
import {WalletVault,privateDir,createOnce,readPrivate,validateIdentity} from './vault.mjs';
// Keep this directory independently durable from execution runtimes and the key vault.
export class WalletRegistry{
 constructor(vaultRoot,registryRoot){this.vault=new WalletVault(vaultRoot);this.root=privateDir(registryRoot);if(resolve(this.vault.root)===this.root||this.root.startsWith(this.vault.root+'/')||this.vault.root.startsWith(this.root+'/'))throw Error('Separate registry and vault storage required');}
 path(network,id){validateIdentity(network,id);return join(this.root,network+'--'+id+'.json');}
 identity(network,id){const r=readPrivate(this.path(network,id));if(r.schema!=='services-wallet-binding/v1'||r.network!==network||r.id!==id)throw Error('Invalid binding');return r;}
 provision(network,id,pass,{create=false}={}){
  try{const r=this.identity(network,id);return this.vault.attach(network,id,r.address,pass);}catch(e){if(e.code!=='ENOENT')throw e;}
  // Existing registry + missing vault must NEVER become a new wallet.
  try{this.identity(network,id);throw Error('Pinned wallet unavailable; restore backup');}catch(e){if(e.code!=='ENOENT')throw e;}
  if(create!==true)throw Error('No binding; explicit first-time provisioning required');
  const identity=this.vault.provision(network,id,pass);
  try{createOnce(this.path(network,id),{schema:'services-wallet-binding/v1',...identity});}catch(e){if(e.code!=='EEXIST')throw e;}
  return this.attach(network,id,pass);
 }
 attach(network,id,pass){const r=this.identity(network,id);return this.vault.attach(network,id,r.address,pass);}
 recover(network,id,backup,pass){const r=this.identity(network,id),b=readPrivate(backup);if(b.network!==network||b.id!==id||b.address!==r.address)throw Error('Recovery does not match pinned identity');this.vault.restore(backup,pass);return this.attach(network,id,pass);}
}
