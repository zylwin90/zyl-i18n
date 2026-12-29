<script setup lang="ts">
import { useI18n } from 'vue-i18n';

const { t } = useI18n();
const title = t('home.title');
// 故意保留一个不存在的 key，用于验证黄色缺失提示。
const missing = t('home.missing');
</script>

<template>
  <main>
    <h1>{{ title }}</h1>
    <button :title="t('common.save')">{{ $t('common.save') }}</button>
    <p>{{ t('home.welcome', { name: 'Vue' }) }}</p>
    <p>{{ missing }}</p>
  </main>
</template>
