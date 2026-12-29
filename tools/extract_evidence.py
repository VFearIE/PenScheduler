#!/usr/bin/env python3
"""Offline evidence extraction. Output is diagnostic data; never execute extracted scripts."""
import argparse,base64,binascii,hashlib,json,re
from pathlib import Path

def extract(source,destination):
    obj=json.loads(Path(source).read_text());data=obj.get('data',obj);e=data.get('evidence',data)
    if e.get('schema_version')!=1 or not e.get('read_only'):raise ValueError('unsupported evidence schema')
    destination=Path(destination);destination.mkdir(parents=True,exist_ok=False)
    rows=[]
    for number,item in enumerate(e.get('files',[])):
        row={k:item.get(k) for k in ['path','resolved','status','complete','requested_bytes','captured_bytes','sha256','captured_sha256']}
        encoded=item.get('raw_base64')
        if isinstance(encoded,str):
            try:
                raw=base64.b64decode(encoded,validate=True);digest=hashlib.sha256(raw).hexdigest()
                if digest!=item.get('captured_sha256') or len(raw)!=item.get('captured_bytes'):raise ValueError('captured bytes mismatch')
                if item.get('complete') and (digest!=item.get('sha256') or len(raw)!=item.get('requested_bytes')):raise ValueError('original bytes mismatch')
                name=re.sub(r'[^A-Za-z0-9_.-]','_',Path(str(item.get('path') or 'artifact')).name)[:80] or 'artifact'
                target=f'{number:03d}-{name}.bin';(destination/target).write_bytes(raw);row.update(extracted=target,verified=True)
            except (ValueError,binascii.Error) as error:row.update(verified=False,error=str(error))
        rows.append(row)
    sections=[]
    for index,(name,item) in enumerate(e.get('sections',{}).items()):
        safe=re.sub(r'[^A-Za-z0-9_.-]','_',name)[:80];target=f'section-{index:02d}-{safe}.txt'
        if isinstance(item.get('text'),str):(destination/target).write_text(item['text'])
        sections.append({'section':name,'status':item.get('status'),'file':target})
    manifest={'schema':1,'note':'read-only diagnostic evidence; never execute extracted files','summary':e.get('summary'),'files':rows,'sections':sections,'missing':e.get('missing',[])}
    (destination/'INDEX.json').write_text(json.dumps(manifest,ensure_ascii=False,indent=2)+'\n')
    return {'files':len(rows),'verified':sum(x.get('verified',False) for x in rows),'invalid':sum(x.get('verified') is False for x in rows),'sections':len(sections)}
if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__);parser.add_argument('source');parser.add_argument('destination');args=parser.parse_args();result=extract(args.source,args.destination);print(json.dumps(result));raise SystemExit(1 if result['invalid'] else 0)
