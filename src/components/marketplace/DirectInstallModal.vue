<script setup lang="ts">
/** 从 .tar.gz 直链安装脚本弹窗：目录名（package_id）与分类由压缩包内 neomacro.yml 决定。 */
import { ref } from 'vue'
import { marketplaceConflictFrom } from '@/api/marketplace'
import { runInstallUrl } from '@/stores/marketplace'
import type { MarketplaceConflictPayload } from '@/types/marketplace'
import { notify } from '@/stores/workspace'
import AppModal from '@/components/ui/AppModal.vue'
import AppButton from '@/components/ui/AppButton.vue'
import AppInput from '@/components/ui/AppInput.vue'
import AppCheckbox from '@/components/ui/AppCheckbox.vue'

const emit = defineEmits<{ close: [] }>()

const url = ref('')
const sha256 = ref('')
const enableAfter = ref(true)
const submitting = ref(false)
const errorText = ref('')
const conflict = ref<MarketplaceConflictPayload | null>(null)

async function submit(overwrite = false): Promise<void> {
  if (!url.value.trim() || submitting.value) return
  submitting.value = true
  errorText.value = ''
  try {
    const res = await runInstallUrl({
      url: url.value.trim(),
      sha256: sha256.value.trim() || undefined,
      enabled: enableAfter.value,
      overwrite,
    })
    const trustNote = res.requiresTrust ? '（含高危权限，运行前需在游戏内确认授权）' : ''
    notify(`已从直链安装 ${res.record.packageId} v${res.record.installedVersion}${trustNote}`, 'success')
    emit('close')
  } catch (e) {
    const parsed = marketplaceConflictFrom(e)
    if (parsed) {
      conflict.value = parsed
    } else {
      errorText.value = e instanceof Error ? e.message : String(e)
    }
  } finally {
    submitting.value = false
  }
}
</script>

<template>
  <AppModal title="从 URL 直接安装（.tar.gz）" size="md" :dismissible="!submitting" @close="emit('close')">
    <div class="field">
      <label>.tar.gz 脚本包地址</label>
      <AppInput
        v-model="url"
        class="mono"
        placeholder="https://example.com/packages/author.script-1.0.0.tar.gz"
        autofocus
        @keydown.enter="submit(false)"
      />
      <span class="hint">
        归档包须包含合法的 neomacro.yml（含 package_id、name、author、version），宏目录名与分类将自动由清单决定。
      </span>
    </div>

    <div class="field">
      <label>SHA-256 校验和（可选，推荐填写）</label>
      <AppInput v-model="sha256" class="mono" placeholder="64 位十六进制摘要" />
    </div>

    <label class="opt-row">
      <AppCheckbox v-model="enableAfter" />
      <span>安装后立即启用（高危权限仍需在游戏内确认）</span>
    </label>

    <div v-if="conflict" class="conflict-box">
      <i-codicon-warning />
      <div>
        <strong>已存在同身份宏（{{ conflict.existingMacroId }}）</strong>
        <p>是否覆盖已有宏目录？</p>
      </div>
    </div>

    <p v-if="errorText" class="error-text">{{ errorText }}</p>

    <template #footer>
      <AppButton variant="ghost" @click="emit('close')">取消</AppButton>
      <AppButton v-if="conflict" variant="danger" :disabled="submitting" @click="submit(true)">
        {{ submitting ? '覆盖安装中…' : '覆盖安装' }}
      </AppButton>
      <AppButton v-else variant="primary" :disabled="!url.trim() || submitting" @click="submit(false)">
        <i-codicon-cloud-download />
        {{ submitting ? '下载并安装中…' : '安装' }}
      </AppButton>
    </template>
  </AppModal>
</template>

<style scoped>
.mono {
  font-family: var(--font-mono);
}

.opt-row {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12.5px;
  cursor: pointer;
  margin-top: 6px;
}

.conflict-box {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  margin-top: 12px;
  padding: 10px 12px;
  border-radius: var(--radius-sm);
  background: color-mix(in srgb, var(--danger) 12%, transparent);
  border: 1px solid color-mix(in srgb, var(--danger) 35%, transparent);
  font-size: 12.5px;
}

.conflict-box svg {
  width: 14px;
  height: 14px;
  color: var(--danger);
  flex: none;
  margin-top: 2px;
}

.conflict-box p {
  margin: 4px 0 0;
  color: var(--text-2);
}

.hint {
  font-size: 11px;
  color: var(--text-3);
}

.error-text {
  margin: 8px 0 0;
  font-size: 12px;
  color: var(--danger);
}

/* AppButton 内图标：14px（按钮档） */
.app-btn svg {
  width: 14px;
  height: 14px;
}
</style>
