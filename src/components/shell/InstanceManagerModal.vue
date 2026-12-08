<script setup lang="ts">
/** 实例管理弹窗：查看全部实例（地址 / 配对状态 / 添加与最近连接时间），切换 / 移除 / 添加。 */
import { computed, onMounted, ref } from 'vue'
import { loadDevice } from '@/api/credentials'
import { sortedInstances, currentInstanceHost, switchInstance, removeInstanceEntry } from '@/stores/instances'
import AppModal from '@/components/ui/AppModal.vue'
import AppButton from '@/components/ui/AppButton.vue'
import InstanceAddModal from '@/components/shell/InstanceAddModal.vue'

const emit = defineEmits<{ close: [] }>()

const rows = sortedInstances
const currentHost = computed(() => currentInstanceHost())

/** 配对信息（IndexedDB 按 host 查询）；undefined = 查询中 */
const paired = ref<Record<string, { label: string; clientId: string } | null>>({})
const showAdd = ref(false)

/** 二次确认的移除目标（null = 未在确认中） */
const removeTarget = ref<string | null>(null)
const removeTargetIsCurrent = computed(() => removeTarget.value !== null && removeTarget.value === currentHost.value)

function askRemove(host: string): void {
  // TODO(debug): 验证后移除
  console.log('[askRemove]', host)
  removeTarget.value = host
}

function confirmRemove(): void {
  const host = removeTarget.value
  removeTarget.value = null
  if (host) removeInstanceEntry(host)
}

async function loadPairInfo(): Promise<void> {
  await Promise.all(
    rows.value.map(async (e) => {
      try {
        const d = await loadDevice(e.host)
        paired.value[e.host] = d ? { label: d.label, clientId: d.clientId } : null
      } catch {
        paired.value[e.host] = null
      }
    }),
  )
}

onMounted(loadPairInfo)

const fmt = (ts: number): string =>
  new Date(ts).toLocaleString('zh-CN', {
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })

function addInstance(): void {
  showAdd.value = true
}
</script>

<template>
  <AppModal title="管理实例" :width="640" @close="emit('close')">
    <div class="inst-list">
      <p v-if="rows.length === 0" class="empty">暂无实例记录，连接过一个 NeoMacros 实例后会出现在这里。</p>

      <div v-for="e in rows" :key="e.host" class="row">
        <div class="row-main">
          <div class="row-host">
            <span class="mono host">{{ e.host }}</span>
            <span v-if="e.host === currentHost" class="chip cur">当前</span>
            <span class="chip" :class="paired[e.host] ? 'ok' : 'off'">
              {{ paired[e.host] === undefined ? '…' : paired[e.host] ? '已配对' : '未配对' }}
            </span>
          </div>
          <div class="row-meta mono">
            <span>添加 {{ fmt(e.addedAt) }}</span>
            <span>最近连接 {{ fmt(e.lastUsedAt) }}</span>
            <span v-if="paired[e.host]">{{ paired[e.host]!.label }} · {{ paired[e.host]!.clientId }}</span>
          </div>
        </div>
        <div class="row-actions">
          <AppButton class="sm" :disabled="e.host === currentHost" @click="switchInstance(e.host)">
            切换
          </AppButton>
          <AppButton variant="ghost" class="sm danger" @click="askRemove(e.host)">移除</AppButton>
        </div>
      </div>
    </div>

    <template #footer>
      <AppButton variant="ghost" @click="emit('close')">关闭</AppButton>
      <AppButton variant="primary" @click="addInstance">添加实例…</AppButton>
    </template>

    <!-- 添加实例子弹窗（叠于本弹窗之上）；关闭后刷新配对状态与列表 -->
    <InstanceAddModal v-if="showAdd" @close="showAdd = false; void loadPairInfo()" />

    <!-- 移除二次确认 -->
    <AppModal v-if="removeTarget" title="移除实例" :width="400" @close="removeTarget = null">
      <p>
        确定移除 {{ removeTarget }}？
        <template v-if="removeTargetIsCurrent">该实例当前已连接，移除后将断开并返回连接页。</template>
        <template v-else>仅从列表移除，配对凭据保留，重新添加无需重新配对。</template>
      </p>
      <template #footer>
        <AppButton variant="ghost" @click="removeTarget = null">取消</AppButton>
        <AppButton variant="danger" @click="confirmRemove">移除</AppButton>
      </template>
    </AppModal>
  </AppModal>
</template>

<style scoped>
.inst-list {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-height: 120px;
}

.empty {
  margin: 24px 0;
  text-align: center;
  color: var(--text-3);
  font-size: 12px;
}

.row {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 8px 10px;
  border-radius: var(--radius-sm);
}

.row:hover {
  background: var(--hover);
}

.row-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.row-host {
  display: flex;
  align-items: center;
  gap: 8px;
}

.host {
  font-size: 13px;
  color: var(--text-1);
}

.row-meta {
  display: flex;
  gap: 14px;
  font-size: 11px;
  color: var(--text-3);
}

.chip.cur {
  background: var(--selected);
  color: var(--text-1);
}

.chip.ok {
  background: color-mix(in srgb, var(--success) 14%, transparent);
  color: var(--success);
}

.chip.off {
  background: var(--control);
  color: var(--text-3);
}

.row-actions {
  display: flex;
  gap: 6px;
  flex: none;
}

.sm {
  height: 24px;
  padding: 0 10px;
  font-size: 12px;
}

.sm.danger:hover:not(:disabled) {
  color: var(--danger);
}
</style>
