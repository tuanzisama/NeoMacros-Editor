<script setup lang="ts">
/**
 * 市场左栏底部「账号」组（E-R-2）：未登录 = 登录按钮；已登录 = username + 菜单
 * （我的包 / API keys / 退出）。也复用于 SettingsView 账号段。
 */
import { account, openLogin, signOut } from '@/stores/account'
import { registryConfig } from '@/api/registry'
import AppIcon from '@/components/ui/AppIcon.vue'
import AppPopover from '@/components/ui/AppPopover.vue'
</script>

<template>
  <div class="account-box">
    <template v-if="!account.user">
      <button class="btn btn-ghost full" @click="openLogin('login')">
        <AppIcon name="key" :size="13" />
        登录 registry
      </button>
    </template>
    <template v-else>
      <AppPopover side="top" align="start">
        <template #trigger>
          <button class="btn btn-ghost full account-trigger" :title="`@${account.user.username}`">
            <AppIcon name="explorer" :size="13" />
            <span class="grow truncate">@{{ account.user.username }}</span>
            <AppIcon name="chevron" :size="12" class="caret" />
          </button>
        </template>
        <div class="menu">
          <div class="menu-user mono">@{{ account.user.username }}</div>
          <button class="menu-item" @click="account.myPackagesModal = true">
            <AppIcon name="package" :size="13" />
            我的包
          </button>
          <button class="menu-item" @click="account.apiKeysModal = true">
            <AppIcon name="key" :size="13" />
            API keys
          </button>
          <button class="menu-item danger" @click="signOut">
            <AppIcon name="close" :size="13" />
            退出登录
          </button>
        </div>
      </AppPopover>
    </template>
    <div class="reg-base mono" :title="registryConfig.baseUrl">{{ registryConfig.baseUrl.replace(/^https?:\/\//, '') }}</div>
  </div>
</template>

<style scoped>
.account-box {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.btn.full {
  width: 100%;
  justify-content: flex-start;
  font-size: 12.5px;
}

.account-trigger {
  font-weight: 600;
}

.grow {
  flex: 1;
  min-width: 0;
  text-align: left;
}

.truncate {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.caret {
  color: var(--text-3);
  transform: rotate(-90deg);
}

.menu {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.menu-user {
  padding: 4px 8px 8px;
  font-size: 11px;
  color: var(--text-3);
  border-bottom: 1px solid var(--divider);
  margin-bottom: 4px;
}

.menu-item {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 8px;
  border-radius: var(--radius-sm);
  font-size: 12.5px;
  color: var(--text-2);
  background: transparent;
  text-align: left;
}

.menu-item:hover {
  background: var(--hover);
  color: var(--text-1);
}

.menu-item.danger:hover {
  color: var(--danger);
}

.reg-base {
  font-size: 10px;
  color: var(--text-3);
  padding: 0 8px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
