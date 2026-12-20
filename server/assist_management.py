"""Loopback operator management over device-originated assistance sessions."""
MODELS={'Almond_V0':'P5','RK3562_Y02_V0':'X7 Pro','RK3562_Y02-1_V0':'X7P 长续航','RK3562_Y03_V0':'X7','RK3562_Melon_V0':'X6P','RK3562_Olive_V0':'P6','RK3562_Orange_V0':'Space X','RK3562_Y07_V0':'Y07','RK3562_Y16_V0':'Y16','Cherry-3566_V0':'X3S','RK3566_Cherry_V0':'X3S'}
def install(Broker,Reject):
    original=Broker.developer
    actions={'management-list','management-pair','management-status','management-command','management-stop','management-rename'}
    def management(self,action,data,bearer,ip):
        if action not in actions:return original(self,action,data,bearer,ip)
        with self.lock:
            self.gc();self.authenticate(bearer,ip)
            if ip not in ('127.0.0.1','::1'):raise Reject(403,'internal only')
            self.allow(('management',),600,60)
            def label(s):
                manual=s.get('management_name','');board=s.get('board','')
                return manual if manual and manual!='自动识别' else MODELS.get(board,board or '未知设备（等待识别）')
            if action=='management-list':return {'devices':[{'id':s['id'],'name':label(s),'board':s.get('board',''),'online':self.clock()-s['seen']<20,'paired':s['paired'],'remaining':max(0,int(s['expires']-self.clock()))} for s in self.sessions.values()]}
            if action=='management-pair':
                name=data.get('name')
                if name not in ('自动识别','P5','X7 Pro','X3S','Space X','其他设备'):raise Reject(400,'invalid model')
                paired=original(self,'pair',{'code':data.get('code')},bearer,ip);s=self.sessions[paired['session']];s['management_name']=name
                return {'ok':True,'session':s['id'],'remaining':paired['remaining'],'name':label(s)}
            s=self.sessions.get(data.get('session',''))
            if not s:raise Reject(409,'device session ended')
            if action=='management-rename':
                name=data.get('name')
                if not isinstance(name,str) or not 1<=len(name.strip())<=40 or any(ord(c)<32 or ord(c)==127 for c in name):raise Reject(400,'invalid device name')
                s['management_name']=name.strip()
                return {'ok':True,'session':s['id'],'name':label(s)}
            if action=='management-stop':
                del self.sessions[s['id']]
                self.changed.notify_all()
                return {'ok':True}
            if not s['paired']:raise Reject(409,'device assistance not paired')
            request=dict(data,developer_token=s['developer'])
            return original(self,'status' if action=='management-status' else 'command',request,bearer,ip)
    Broker.developer=management
