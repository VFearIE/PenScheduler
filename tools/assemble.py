from pathlib import Path
import json, os, sys, re, subprocess, shutil
P=Path
os.chdir(P(__file__).resolve().parents[1])
pkg=json.loads(P('package.json').read_text(encoding='utf-8'))
parts=['core','journal','assist','internal-debug','startup','speaker','awake','pen-tip','touch-gain','reset','desktop','recovery','page','actions','network','lifecycle']
code='\n'.join(P('view/'+s+'.js').read_text(encoding='utf-8') for s in parts).replace('__VERSION__',pkg['version'])
code=re.sub(r'^export \{[^\n]+\}\s*;?\s*$', '', code, flags=re.M)
smooth=P('view/smooth.sh').read_text()
subprocess.run(['sh','-n'],input=smooth,text=True,check=True)
code=code.replace('/*SMOOTH_SOURCE*/null',json.dumps(smooth))
watch=P('view/hold.sh').read_text(encoding='utf-8')
assert 'HOLD108' in watch
if shutil.which('sh'):
    subprocess.run(['sh','-n'],input=watch,text=True,check=True)
code=code.replace('/*HOLD_SOURCE*/null',json.dumps(watch))
speaker=P('view/speaker-control.sh').read_text()
subprocess.run(['sh','-n'],input=speaker,text=True,check=True)
code=code.replace('/*SPEAKER_SOURCE*/null',json.dumps(speaker))
html=P('view/template.html').read_text(encoding='utf-8')
assert re.findall(r'class="caption[^"\n]*">([^<]+)',html)==['工具','无声模式','系统休眠','智能笔头','触控增强','屏幕帧率','开机保持设置','状态监控']
assert 'enhancementTitleLine' in html and '>系</text>' in html and '>强</text>' in html
assert html.count('class="card about"')==1 and html.index('class="card about"')>html.index('状态监控') and 'aboutWrap' in html
assert '.test {width:100%' in P('src/pages/index/index.less').read_text(encoding='utf-8')
assert '<probe-driver v-if="driveOn">' in html and "backgroundColor:this.flip?" in P('view/page.js').read_text()
secret="const UPLOAD_SECRET = 'elD5Ffnz7l9NRSlj1wECYlnAOYS2FsbU'"
code=code.replace('__TOUCH_BOOT_TEMPLATE__',json.dumps(P('view/touch-boot.sh').read_text()))
check=subprocess.run(['node','--input-type=module','--check'],input=code,text=True,encoding='utf-8')
check.check_returncode()
P('src/pages/index/index.vue').write_text(html+'\n<script>\n'+code.replace('const RELEASE',secret+'\nconst RELEASE')+'\n</script>\n<style lang="less" scoped>\n@import "./index.less";\n</style>\n',encoding='utf-8')
print('PASS page assembly, fixed card order, redraw driver, JS syntax',pkg['version'])
