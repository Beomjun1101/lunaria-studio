// Fingerprint the studio code separately from the model artwork. Only
// executable/UI changes need a full page restart after an avatar refresh.
import {createHash} from 'node:crypto';
import {readFile,readdir} from 'node:fs/promises';
export async function studioEdition(){
  const dir=new URL('./studio/',import.meta.url);
  const names=(await readdir(dir)).filter(name=>/\.(js|css)$/.test(name)).sort();
  const page=await readFile(new URL('./index.html',import.meta.url),'utf8');
  const hash=createHash('sha256').update(page);
  for(const name of names)hash.update(name).update(await readFile(new URL(name,dir)));
  const version=hash.digest('hex').slice(0,32);
  return {version,page:Buffer.from(page.replace('data-build=""','data-build="'+version+'"'))};
}
