<script setup lang="ts">
/**
 * 市场左栏底部「账号」组（E-R-2）：未登录 = 登录按钮；已登录 = username + 菜单
 * （我的包 / API keys / 退出）。也复用于 SettingsView 账号段。
 */
import { account, openLogin, signOut } from '@/stores/account'
import { registryConfig } from '@/api/registry'
import AppButton from '@/components/ui/AppButton.vue'
import AppPopover from '@/components/ui/AppPopover.vue'
</script>

<template>
  <div class="account-box">
    <template v-if="!account.user">
      <AppButton variant="ghost" class="full" @click="openLogin('login')">
        <i-codicon-key />
        登录 registry
      </AppButton>
    </template>
    <template v-else>
      <AppPopover side="top" align="start">
        <template #trigger>
          <AppButton variant="ghost" class="full account-trigger" :title="`@${account.user.username}`">
            <i-codicon-files />
            <span class="grow truncate">@{{ account.user.username }}</span>
            <i-codicon-chevron-right class="caret" />
          </AppButton>
        </template>
        <div class="menu">
          <div class="menu-user mono">@{{ account.user.username }}</div>
          <button class="menu-item" @click="account.myPackagesModal = true">
            <i-codicon-package />
            我的包
          </button>
          <button class="menu-item" @click="account.apiKeysModal = true">
            <i-codicon-key />
            API keys
          </button>
          <button class="menu-item danger" @click="signOut">
            <i-codicon-close />
            退出登录
          </button>
        </div>
      </AppPopover>
    </template>
    <div class="reg-base mono" :title="registryConfig.baseUrl">{{ registryConfig.baseUrl.replace(/^https?:\/\//, '') }}</div>
  </div>
</template>

<style scoped>
.mono {
  font-family: var(--font-mono);
}

.full {
  width: 100%;
  justify-content: flex-start;
}

/* AppButton 内图标：14px（按钮档） */
.app-btn svg {
  width: 14px;
  height: 14px;
}

.account-trigger {
  font-weight: 600;
}

.account-trigger svg {
  width: 13px;
  height: 13px;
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

/* 弹层向上（side=top），右侧尖角旋为向上指示 */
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
  padding: 5px 8px;
  border-radius: var(--radius-sm);
  font-size: 12.5px;
  color: var(--text-2);
  background: transparent;
  text-align: left;
}

.menu-item svg {
  width: 13px;
  height: 13px;
  flex: none;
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
