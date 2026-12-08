<script setup lang="ts">
import { computed, ref } from 'vue'
import { connection, statusLabel, disconnect } from '@/stores/connection'
import { macros } from '@/stores/macros'
import { sortedInstances, currentInstanceHost, switchInstance } from '@/stores/instances'
import AppDropdownMenu from '@/components/ui/AppDropdownMenu.vue'
import type { MenuItem } from '@/components/ui/AppDropdownMenu.vue'
import AppModal from '@/components/ui/AppModal.vue'
import AppButton from '@/components/ui/AppButton.vue'
import InstanceManagerModal from '@/components/shell/InstanceManagerModal.vue'
import IconServer from '~icons/codicon/server'
import IconGear from '~icons/codicon/gear'
import IconPlug from '~icons/codicon/plug'

/** 当前实例 host（连接中优先，未连接取记忆 host） */
const currentHost = computed(() => currentInstanceHost())

const showManage = ref(false)
const showDisconnectConfirm = ref(false)
const canDisconnect = computed(
  () => connection.sessionEstablished || connection.status === 'online',
)

const instanceItems = computed<MenuItem[]>(() => {
  const items: MenuItem[] = sortedInstances.value.map((e) => ({
    id: `inst:${e.host}`,
    label: e.host,
    icon: IconServer,
    checked: e.host === currentHost.value,
  }))
  items.push(
    { id: 'manage', label: '管理实例…', icon: IconGear, separatorBefore: items.length > 0 },
    {
      id: 'disconnect',
      label: '断开连接',
      icon: IconPlug,
      danger: true,
      disabled: !canDisconnect.value,
      separatorBefore: false,
    },
  )
  return items
})

function onInstanceSelect(id: string): void {
  if (id.startsWith('inst:')) {
    switchInstance(id.slice(5))
  } else if (id === 'manage') {
    showManage.value = true
  } else if (id === 'disconnect') {
    showDisconnectConfirm.value = true
  }
}

function confirmDisconnect(): void {
  showDisconnectConfirm.value = false
  // 主动断开：reconcile 会送回连接页；lastHost 保留供快速重连
  disconnect()
}
</script>

<template>
  <header class="titlebar">
    <div class="brand">
      <span class="logo"><i-lucide-zap /></span>
      <span class="name">NeoMacros 面板</span>
    </div>
    <!-- 命令中心式连接胶囊（居中） -->
    <div class="conn" :class="connection.status">
      <span class="badge-dot dot" />
      <span>{{ statusLabel }}</span>
    </div>
    <div class="meta-side">
      <span v-if="connection.status === 'online' && connection.meta" class="meta">
        MC {{ connection.meta.gameVersion }} · mod v{{ connection.meta.modVersion }} ·
        :{{ macros.server?.port ?? '—' }}
      </span>
      <span v-else-if="connection.host" class="meta">{{ connection.host }}</span>

      <!-- 实例切换器（右上角） -->
      <AppDropdownMenu :items="instanceItems" align="end" @select="onInstanceSelect">
        <button class="inst-btn" title="切换实例">
          <i-codicon-server class="inst-icon" />
          <span v-if="currentHost" class="inst-host">{{ currentHost }}</span>
          <i-codicon-chevron-down class="inst-caret" />
        </button>
      </AppDropdownMenu>
    </div>

    <InstanceManagerModal v-if="showManage" @close="showManage = false" />

    <!-- 断开确认 -->
    <AppModal
      v-if="showDisconnectConfirm"
      title="断开连接"
      :width="380"
      @close="showDisconnectConfirm = false"
    >
      <p>确定断开当前实例？断开后将返回连接页。</p>
      <template #footer>
        <AppButton variant="ghost" @click="showDisconnectConfirm = false">取消</AppButton>
        <AppButton variant="danger" @click="confirmDisconnect">断开</AppButton>
      </template>
    </AppModal>
  </header>
</template>

<style scoped>
.titlebar {
  height: var(--titlebar-h);
  display: flex;
  align-items: center;
  padding: 0 12px;
  background: var(--bg-chrome);
  border-bottom: 1px solid var(--border);
  flex: none;
}

.brand {
  display: flex;
  align-items: center;
  gap: 8px;
  font-weight: 600;
  font-size: 12px;
  letter-spacing: 0.2px;
  flex: 1;
  min-width: 0;
}

.logo {
  width: 16px;
  height: 16px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: var(--accent-strong);
  color: var(--on-accent);
  border-radius: var(--radius-sm);
}

.logo svg {
  width: 10px;
  height: 10px;
}

.name {
  white-space: nowrap;
}

/* 居中连接胶囊（VS Code 命令中心形态） */
.conn {
  display: flex;
  align-items: center;
  gap: 7px;
  height: 22px;
  padding: 0 12px;
  font-size: 12px;
  color: var(--text-2);
  background: var(--bg-elevated);
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  flex: none;
}

.conn .dot {
  background: var(--text-3);
}

.conn.online .dot {
  background: var(--success);
}

.conn.probing .dot,
.conn.reconnecting .dot {
  background: var(--warning);
}

.conn.unreachable .dot,
.conn.unpaired .dot {
  background: var(--danger);
}

.conn.online {
  color: var(--text-1);
}

.meta-side {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  min-width: 0;
}

.meta {
  color: var(--text-3);
  font-family: var(--font-mono);
  font-size: 11px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

/* 实例切换器按钮（与连接胶囊同形） */
.inst-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 22px;
  padding: 0 8px;
  background: var(--bg-elevated);
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  font-size: 11px;
  font-family: var(--font-mono);
  color: var(--text-2);
  flex: none;
  transition:
    color var(--dur) var(--ease),
    border-color var(--dur) var(--ease);
}

.inst-btn:hover {
  color: var(--text-1);
  border-color: var(--border-strong);
}

.inst-icon {
  width: 12px;
  height: 12px;
  flex: none;
}

.inst-host {
  max-width: 160px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.inst-caret {
  width: 10px;
  height: 10px;
  color: var(--text-3);
  flex: none;
}
</style>
