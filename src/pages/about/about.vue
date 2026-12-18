<template>
    <scroller class="standalone" scroll-direction="vertical" show-scrollbar="false">
        <div class="details">
            <text class="name">笔上调度</text>
            <text class="line">版本号：1.0.9</text>
            <text class="line">作者：VFearlE</text>
            <text class="line">发行日期：2026-12-19</text>
            <text class="caption">特别鸣谢</text>
            <text class="line">X6P 适配 - 56dz</text>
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
</style>
