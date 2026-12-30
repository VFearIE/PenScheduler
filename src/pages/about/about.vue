<template>
    <scroller class="standalone" scroll-direction="vertical" show-scrollbar="false">
        <div class="details">
            <image class="mark" :src="mark"></image>
            <text class="name">笔上调度</text>
            <text class="line">版本号：1.1.6</text>
            <text class="line">作者：VFearIE</text>
            <text class="line">发行日期：2027-01-01</text>
            <div class="creditsWindow">
                <text class="caption">特别鸣谢</text>
                <scroller class="creditsScroll" scroll-direction="vertical" show-scrollbar="true">
                    <div v-for="person in credits" :key="person.name" class="creditRow"><text class="creditName">{{person.name}}</text><text class="credit">{{person.detail}}</text></div>
                </scroller>
            </div>
            <text class="contact">联系我：676767767.xyz</text>
            <text class="repo">开源地址：github.com/VFearIE/PenScheduler</text>
        </div>
    </scroller>
</template>

<script>
import mark from '../../../images/about-mark.png'
export default { data() { return {mark,credits:[{name:'56dz',detail:'适配了X6P等一系列B类设备，并对P5等C类设备帧率调节路径实现有重要帮助'},{name:'nval',detail:'PB浏览器项目证明了P5上能够实现APP内60帧，渲染路径对于本项目有启发性'},{name:'小恒',detail:'OpenFalcon 项目证明了 P5上可以实现一定体系下的60帧，源码对于掌握P5的渲染流程有着重要帮助'}]} } }
</script>

<style lang="less" scoped>
.standalone {width:100%;height:100%;background-color:#edf2f9;}
.details {align-items:center;padding-top:24px;padding-bottom:24px;flex-shrink:0;}
.mark {width:64px;height:64px;margin-bottom:8px;flex-shrink:0;}
.name {font-size:26px;font-weight:bold;color:#17355a;}
.line {margin-top:4px;font-size:14px;color:#315da8;}
.creditsWindow {width:92%;max-width:560px;height:260px;margin-top:12px;background-color:#f4f7fd;border-radius:14px;flex-shrink:0;}
.creditsScroll {width:100%;flex:1;}
.caption {margin:10px 12px;font-size:16px;font-weight:bold;color:#17355a;flex-shrink:0;}
.creditRow {margin:0px 10px 7px;padding:10px;background-color:#ffffff;border-radius:10px;flex-shrink:0;}
.creditName {font-size:15px;font-weight:bold;color:#17355a;flex-shrink:0;}
.contact {margin-top:12px;font-size:12px;color:#526681;}
.repo {margin-top:3px;font-size:12px;color:#254d89;}
.credit {font-size:13px;line-height:20px;margin-top:5px;color:#4c6380;flex-shrink:0;}
</style>
