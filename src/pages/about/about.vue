<template>
    <scroller class="standalone" scroll-direction="vertical" show-scrollbar="false">
        <div class="details">
            <text class="name">笔上调度</text>
            <text class="line">版本号：1.0.9</text>
            <text class="line">作者：VFearlE</text>
            <text class="line">发行日期：2026-12-19</text>
            <text class="caption">特别鸣谢</text>
            <text class="credit">56dz: 适配了X6P等一系列B类设备，并对P5等C类设备帧率调节路径实现有重要帮助</text>
<text class="credit">nval: PB浏览器项目证明了P5上能够实现APP内60帧，渲染路径对于本项目有启发性</text>
<text class="credit">小恒: OpenFalcon 项目证明了 P5上可以实现一定体系下的60帧，源码对于掌握P5的渲染流程有着重要帮助</text>
            <text class="contact">联系我：676767767.xyz</text>
            <text class="repo">开源地址：github.com/VFearIE/PenScheduler</text>
        </div>
    </scroller>
</template>

<script>
export default { data() { return {} } }
</script>

<style lang="less" scoped>
.standalone {width:100%;height:100%;background-color:#edf2f9;}
.details {align-items:center;padding-top:14px;padding-bottom:14px;}
.name {font-size:23px;font-weight:bold;color:#17355a;}
.line {margin-top:4px;font-size:14px;color:#315da8;}
.caption {margin-top:12px;font-size:16px;font-weight:bold;color:#17355a;}
.contact {margin-top:12px;font-size:12px;color:#526681;}
.repo {margin-top:3px;font-size:12px;color:#254d89;}
.credit {font-size:13px;line-height:19px;margin:6px 14px;color:#315da8;}
</style>
