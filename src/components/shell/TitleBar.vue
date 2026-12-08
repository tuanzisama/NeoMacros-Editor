<script setup lang="ts">
import { connection, statusLabel } from '@/stores/connection'
import { macros } from '@/stores/macros'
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
    </div>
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
  justify-content: flex-end;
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
</style>
