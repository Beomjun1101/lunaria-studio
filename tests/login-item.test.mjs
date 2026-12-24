import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,mkdirSync,mkdtempSync,readFileSync,rmSync,symlinkSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {loginItem} from '../desktop/login-item.cjs';

test('Windows checks only the named user item with the exact standby arguments',()=>{
  const exe='C:\\My Apps\\전자\\electron.exe',entry='C:\\My Apps\\전자\\standby.cjs';
  const writes=[],items=[];
  const app={
    getLoginItemSettings(options){
      assert.deepEqual(options,{path:exe,args:[entry]});
      return {openAtLogin:true,executableWillLaunchAtLogin:true,launchItems:items};
    },
    setLoginItemSettings(options){
      writes.push(options);
      items.length=0;
      if(options.openAtLogin)items.push({...options,scope:'user'});
    }
  };
  const item=loginItem({platform:'win32',app,exe,entry});
  assert.equal(item.enabled(),false);
  assert.throws(()=>item.setEnabled('true'),TypeError);
  assert.deepEqual(writes,[]);
  item.setEnabled(true);
  assert.deepEqual(writes[0],{name:'Lunaria Overlay',path:exe,args:[entry],openAtLogin:true,enabled:true});
  const own=items[0];
  items.splice(0,1,{...own,scope:'machine'},{...own,enabled:false},{...own,args:['another.cjs']},
    {...own,name:'Other software'});
  assert.equal(item.enabled(),false);
  items.push({...own,path:exe.toLowerCase()});
  assert.equal(item.enabled(),true);
  item.setEnabled(false);
  assert.equal(item.enabled(),false);
  assert.deepEqual(writes[1],{...writes[0],openAtLogin:false,enabled:false});
  app.setLoginItemSettings=()=>{};
  assert.throws(()=>item.setEnabled(true),/운영체제/);
});

function fixture(t,custom=true){
  const home=mkdtempSync(join(tmpdir(),'lunaria-login-'));
  t.after(()=>rmSync(home,{recursive:true,force:true}));
  const root=join(home,custom?'custom':'.config'),dir=join(root,'autostart');
  const env={XDG_CONFIG_HOME:custom?root:'not-absolute'};
  const options={platform:'linux',home,env,exe:'/테스트 app/50%/electron',entry:'/my app/test.cjs'};
  return {dir,root,file:join(dir,'lunaria-overlay.desktop'),options};
}

test('Linux writes only on explicit opt-in, respects desktop overrides and removes its own file',t=>{
  for(const custom of [true,false]){
    const {dir,file,options}=fixture(t,custom);
    const item=loginItem(options);
    assert.equal(item.enabled(),false);
    item.setEnabled(false);
    assert.equal(existsSync(dir),false);
    item.setEnabled(true);
    assert.equal(item.enabled(),true);
    const data=readFileSync(file,'utf8');
    assert.ok(data.includes('Exec="/테스트 app/50%%/electron" "/my app/test.cjs"\n'));
    assert.ok(data.includes('Terminal=false\n'));
    for(const override of ['Hidden=true','X-GNOME-Autostart-enabled=false']){
      writeFileSync(file,data+override+'\n');
      assert.equal(item.enabled(),false);
      item.setEnabled(true);
      assert.equal(readFileSync(file,'utf8'),data);
    }
    item.setEnabled(false);
    assert.equal(existsSync(file),false);
  }
});

test('Desktop Exec escapes each quoted argument and rejects injected directives',t=>{
  const {file,options}=fixture(t);
  for(const entry of ['relative','/foo\nExec=bad','/foo\rHidden=true','/foo\0bad'])
    assert.throws(()=>loginItem({...options,entry}));
  const entry='/my app/\\ "`$%U/archive.cjs';
  loginItem({...options,entry}).setEnabled(true);
  const exec=readFileSync(file,'utf8').split('\n').find(line=>line.startsWith('Exec='));
  const decoded=exec.replaceAll('\\\\','\\').replace(/\\(["`$\\])/g,'$1').replaceAll('%%','%');
  assert.equal(decoded,'Exec="'+options.exe+'" "'+entry+'"');
});

test('Linux refuses to replace or remove foreign files, symlinks or a linked autostart folder',t=>{
  for(const kind of ['foreign','link','dir']){
    if(process.platform==='win32'&&kind!=='foreign')continue;
    const {root,dir,file,options}=fixture(t);
    const item=loginItem(options);
    mkdirSync(root,{recursive:true});
    const target=join(root,'other');
    if(kind==='dir'){
      mkdirSync(target);
      symlinkSync(target,dir);
    }else{
      mkdirSync(dir);
      writeFileSync(target,'[Desktop Entry]\nX-Lunaria-Overlay=true\n');
      if(kind==='link')symlinkSync(target,file);
      else writeFileSync(file,'untouched');
      assert.equal(item.enabled(),false);
    }
    for(const value of [true,false])assert.throws(()=>item.setEnabled(value));
    if(kind==='dir')assert.equal(existsSync(file),false);
    else assert.equal(readFileSync(file,'utf8'),kind==='link'?readFileSync(target,'utf8'):'untouched');
  }
});
