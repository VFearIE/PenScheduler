#!/usr/bin/env python3
"""Isolated generator regression: pinned reviewed bytes, stable indexes, no build output."""
from pathlib import Path
import hashlib, importlib.util, re, tempfile

ROOT=Path(__file__).resolve().parents[1]
spec=importlib.util.spec_from_file_location('power_profiles',ROOT/'tools/power_profiles.py')
module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
expected=(
 ('x','RK3562_Y02_V0',('rockchip,rk3562-y02-v10','rockchip,rk3562'),'baseline/x'),
 ('p','Almond_V0',('rockchip,rk3566-almond-v2','rockchip,rk3566'),'baseline/p'),
 ('longlife','RK3562_Y02-1_V0',('rockchip,rk3562-y02-1-v10','rockchip,rk3562'),'longlife'),
 ('space_one','RK3562_Y03_V0',('rockchip,rk3562-y03-v10','rockchip,rk3562'),'space-one'),
)
assert module.PROFILE_SPECS==expected,'saved profile indexes or reviewed DT identities changed'
# Pins preserve all pre-Space-One embedded bytes and independently verified new capture.
sha256={
 'x':('80faafd749b891b8c054cefddffb5acfabb52f7b3dc5d42dee50508f5e6e9059','68275ba7da94a775139dedd8c28d21b4b35139e4f69a8437226cba2fe92a19a0','1136b3415a98b1abeb3f5fbe57315b7c2e75657ee65682a4337ccb9574e192c1'),
 'p':('66440e53459935b842d35865f0bdd07c57df91a8ba79490588ff5e053c133e6d','f187e374c6db1f49f03f0b6c39ef4df858512988ad0923bfeb002cd8f675b399','d8ec2234574fe492de2a44c677d388a25eb53457cf8af2ad3ba228bd43115b04'),
 'longlife':('52a8837a944252f9ab78a4a054e83a48f33c163072470ff0b6485942e6acf85e','7f1ae79d3e9a6df81b15afebadac5204c10bd1901b76efc498ce63fe7763ae74','1136b3415a98b1abeb3f5fbe57315b7c2e75657ee65682a4337ccb9574e192c1'),
 'space_one':('8f6d27c5267f967b8e00049372ca81f23b9e9abbf96af9c168c7d961f4edbf3e','37fe9e2148dda20617d2dd25c38bbd6db6514927ac78f375707b8b044b724c87','1136b3415a98b1abeb3f5fbe57315b7c2e75657ee65682a4337ccb9574e192c1'),
}
source=(ROOT/'native/power/profiles.c').read_text()
def blob(key,name):
 match=re.search(r'static const unsigned char '+key+'_'+name+r'\[\] = \{([0-9,]+)\};',source)
 assert match,(key,name)
 return bytes(map(int,match[1].split(',')))
with tempfile.TemporaryDirectory(prefix='ps-power-generator-') as temp:
 module.ROOT=Path(temp)/'repo';target=module.ROOT/'native/power';target.mkdir(parents=True)
 for key,board,compatible,directory in expected:
  assert blob(key,'compatible')==b'\0'.join(v.encode() for v in compatible)+b'\0'
  for i,(name,filename) in enumerate(module.FILES):
   data=blob(key,name)
   assert hashlib.sha256(data).hexdigest()==sha256[key][i],(key,name,'reviewed bytes changed')
   path=module.ROOT.parent/'evidence'/directory/filename
   path.parent.mkdir(parents=True,exist_ok=True);path.write_bytes(data)
 module.generate()
 for filename in ('profiles.c','profiles.h'):
  assert (target/filename).read_bytes()==(ROOT/'native/power'/filename).read_bytes(),filename+' stale'
 before={filename:(target/filename).read_bytes() for filename in ('profiles.c','profiles.h')}
 module.generate()
 assert all((target/name).read_bytes()==data for name,data in before.items()),'nondeterministic output'
 # Missing reviewed evidence must never silently reuse or partially overwrite output.
 missing=module.ROOT.parent/'evidence/space-one'/module.FILES[-1][1];missing.unlink()
 try:module.generate()
 except FileNotFoundError:pass
 else:raise AssertionError('missing reviewed source accepted')
 assert all((target/name).read_bytes()==data for name,data in before.items()),'failed generation changed output'
print('PASS generator: stable indexes 0/1/2/3, 4 exact DT lists, 12 pinned reviewed file hashes, current generated C/header, deterministic repeat, missing-source refusal without output mutation')
