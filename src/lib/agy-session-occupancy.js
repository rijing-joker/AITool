"use strict";
const fs = require("node:fs/promises"), path = require("node:path");
const fail = () => Object.assign(new Error("AGY_DELETE_BUSY"), { code: "AGY_DELETE_BUSY", status: 409 });
const exited = error => ["ENOENT", "ESRCH"].includes(error.code);
const nativeName = value => /^(?:agy|antigravity)(?:[-.].*)?$/i.test(value.trim());
function option(args, names) {
  for (let i=0;i<args.length;i++) for (const name of names) {
    if (args[i] === name) return args[i+1];
    if (args[i].startsWith(name+"=")) return args[i].slice(name.length+1);
  }
  return null;
}
async function assertClosed(ctx, { proc = "/proc", ownPid = process.pid, uid = process.getuid?.(), deadlineMs = 2000 } = {}) {
  if (process.platform !== "linux") throw fail();
  const deadline = Date.now()+deadlineMs, names = (await fs.readdir(proc)).filter(name=>/^\d+$/.test(name));
  if (names.length>4096) throw fail();
  for (let start=0;start<names.length;start+=16) {
    if (Date.now()>deadline) throw fail();
    await Promise.all(names.slice(start,start+16).map(async name=>{
      if (Number(name)===ownPid) return;
      const directory=path.join(proc,name);let stat;
      try {stat=await fs.stat(directory);} catch(error){if(exited(error))return;throw fail();}
      if (stat.uid!==uid) return;
      // ACP keeps cached sessions without a CLI presence lease. A live native
      // process explicitly using this data directory also prevents deletion.
      let comm;try{comm=await fs.readFile(path.join(directory,'comm'),'utf8');}catch(error){if(exited(error))return;throw fail();}
      if (nativeName(comm)) {
        let raw;try{const s=await fs.stat(path.join(directory,'cmdline'));if(s.size>65536)throw fail();raw=await fs.readFile(path.join(directory,'cmdline'));}catch(error){if(exited(error))return;throw fail();}
        if(raw.length>65536)throw fail();const args=raw.toString('utf8').split('\0').filter(Boolean);
        const gemini=option(args,['--gemini-dir','--gemini_dir']);
        if(gemini){let cwd;try{cwd=await fs.readlink(path.join(directory,'cwd'));}catch(error){if(exited(error))return;throw fail();}
          const root=path.resolve(cwd,gemini,option(args,['--app-data-dir','--app_data_dir'])||'antigravity-cli');
          if(root===ctx.root)throw fail();
        }
      }
      let files;try{files=await fs.readdir(path.join(directory,'fd'));}catch(error){if(['ENOENT','ESRCH','EACCES','EPERM'].includes(error.code))return;throw fail();}
      if(files.length>4096)throw fail();
      const opened=await Promise.all(files.map(async fd=>{try{return await fs.readlink(path.join(directory,'fd',fd));}catch(error){if(['ENOENT','ESRCH','EACCES','EPERM','EINVAL'].includes(error.code))return '';throw fail();}}));
      const selected=path.join(ctx.root,'conversations',ctx.id+'.db');
      if(opened.some(file=>[selected,selected+'-wal',selected+'-shm'].includes(file)||file===ctx.source||file.startsWith(ctx.brain+path.sep)))throw fail();
    }));
  }
}
module.exports={assertClosed};
