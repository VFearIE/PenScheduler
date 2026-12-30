// Browser-only bridge. Keep actual DOM scroll and inertial scrolling in the browser.
function previewRail(vm){
    let release=()=>{}
    function bind(s){
        release()
        const el=vm.$refs.mainRail
        if(!el||s!==vm.railEvents)return
        const v=s.axis==='y',axis=v?'scrollTop':'scrollLeft',size=v?'height':'width'
        const box=el.querySelector('.previewBox'),strip=box.firstElementChild
        const extent=()=>strip[v?'offsetHeight':'offsetWidth'],view=()=>el[v?'clientHeight':'clientWidth']
        const limit=()=>Math.max(0,extent()-view())
        const projected=()=>{
            const max=limit(),pos=el[axis]
            return pos<.6?0:pos>max-.6?max:pos
        }
        let over=0,frame=0,quiet=0,contact=null,last=projected(),at=performance.now(),velocity=0
        const off=[]
        function listen(name,fn,passive=true){el.addEventListener(name,fn,{passive});off.push(()=>el.removeEventListener(name,fn))}
        function draw(){
            if(vm.railEvents!==s)return
            box.style.transform=over?`translate${v?'Y':'X'}(${-over}px)`:'none'
            s.move({contentOffset:{[s.axis]:projected()+over},contentSize:{[size]:extent()}})
        }
        function interrupt(){cancelAnimationFrame(frame);clearTimeout(quiet);frame=0}
        function settle(speed=0){
            interrupt()
            if(!over&&!speed)return
            const start=performance.now(),d=over
            function step(now){
                if(vm.railEvents!==s)return
                const t=(now-start)/1000,k=24
                over=(d+(speed+k*d)*t)*Math.exp(-k*t)
                if(t>.36||(t>.06&&Math.abs(over)<.08))over=0
                draw()
                frame=over?requestAnimationFrame(step):0
            }
            frame=requestAnimationFrame(step)
        }
        function pull(delta){
            if(!s.active||!limit()||!delta)return
            interrupt()
            const cap=vm.railLimit
            over=Math.sign(delta)*cap*(1-Math.exp(-(Math.abs(delta)*.46+Math.max(0,over*Math.sign(delta)))/cap))
            draw()
        }
        function scroll(){
            const pos=projected(),now=performance.now(),dt=now-at,dx=pos-last
            if(dx){
                if(over){interrupt();over=0}
                if(s.active&&limit()&&!contact&&dt<70&&Math.abs(velocity)>.16&&velocity*dx>0&&(pos===0||pos===limit())){
                    settle(Math.sign(dx)*Math.min(65*parseInt(vm.railFling),Math.abs(velocity)*850))
                }
                velocity=dt<90?dx/Math.max(8,dt):0;last=pos;at=now
            }
            draw()
        }
        listen('scroll',scroll)
        listen('wheel',e=>{
            if(e.target.closest('scroller')!==el||!s.active||!limit()||e.ctrlKey)return
            const delta=(v?e.deltaY:Math.abs(e.deltaX)>Math.abs(e.deltaY)?e.deltaX:e.deltaY)*(e.deltaMode===1?16:1)
            if(!delta)return
            e.preventDefault();interrupt()
            const target=projected()+delta
            el[axis]=target
            const extra=target-Math.max(0,Math.min(limit(),target))
            if(extra){pull(extra);quiet=setTimeout(()=>settle(),65)}else{over=0;draw()}
            last=projected();velocity=0
        },false)
        const coord=e=>e.touches[0][v?'clientY':'clientX']
        listen('touchstart',e=>{
            if(e.target.closest('scroller')!==el||e.touches.length!==1)return
            interrupt();contact=coord(e);velocity=0
        })
        listen('touchmove',e=>{
            if(contact===null||e.touches.length!==1)return
            const delta=contact-coord(e);contact=coord(e)
            if((projected()===0&&delta<0)||(projected()===limit()&&delta>0))pull(delta)
            else if(delta*over<0){over=0;draw()}
        })
        const end=()=>{contact=null;settle()}
        listen('touchend',end);listen('touchcancel',end)
        const observer=new ResizeObserver(()=>{interrupt();over=0;last=projected();velocity=0;draw()})
        observer.observe(strip);observer.observe(el);draw()
        release=()=>{interrupt();observer.disconnect();off.forEach(fn=>fn());box.style.transform='none'}
    }
    const stop=vm.$watch('railEvents',bind,{flush:'post'})
    const hidden=()=>{vm.visible=!document.hidden}
    document.addEventListener('visibilitychange',hidden)
    vm.$nextTick(()=>bind(vm.railEvents))
    return ()=>{stop();release();document.removeEventListener('visibilitychange',hidden)}
}
