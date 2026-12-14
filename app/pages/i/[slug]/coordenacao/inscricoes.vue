<script setup lang="ts">
import type { Duty, Ministry } from '~/types'

// Inscrições: a coordenação abre um link com prazo, manda no grupo e aprova quem se
// inscreveu, ajustando as funções. Aprovar cria a pessoa e manda o convite.
useHead({ title: 'Inscrições' })
const route = useRoute()
const { capi, tz, link, prepMonth, refreshInfo } = useChurch()
const toast = useToast()

interface Enrollment {
  id: string
  code: string
  link: string
  title: string
  message: string | null
  month: string | null
  monthLabel: string | null
  closesAt: string
  closedAt: string | null
  open: boolean
  createdAt: string
  counts: { pending: number, approved: number, rejected: number }
}
interface EnrollmentRequest {
  id: string
  displayName: string
  phone: string
  ministryIds: string[]
  unavailableServiceIds: string[]
  servicesInMonth: number
  note: string | null
  status: 'pending' | 'approved' | 'rejected'
  createdAt: string
  updatedAt: string
  decidedAt: string | null
  existingPerson: { id: string, displayName: string, hasAccount: boolean, dutyIds: string[] } | null
  suggestedDutyIds: string[]
}

const { data, refresh } = await useAsyncData(`enrollments-${route.params.slug}`, async () => {
  const [list, catalog] = await Promise.all([
    capi<{ enrollments: Enrollment[] }>('/enrollments'),
    capi<{ ministries: Ministry[], duties: Duty[] }>('/catalog'),
  ])
  return { enrollments: list.enrollments, ministries: catalog.ministries, duties: catalog.duties.filter((d) => d.active), allDuties: catalog.duties }
})

const selectedId = ref<string | null>(null)
const current = computed(() => data.value?.enrollments.find((e) => e.id === selectedId.value) ?? data.value?.enrollments[0] ?? null)

const requests = ref<EnrollmentRequest[]>([])
const loadingRequests = ref(false)
// Funções marcadas em cada pedido pendente (começam pelas sugeridas).
const chosen = reactive<Record<string, Set<string>>>({})
const showAll = reactive<Record<string, boolean>>({})
async function loadRequests() {
  if (!current.value) {
    requests.value = []
    return
  }
  loadingRequests.value = true
  try {
    const res = await capi<{ requests: EnrollmentRequest[] }>(`/enrollments/${current.value.id}/requests`)
    requests.value = res.requests
    for (const r of res.requests) {
      if (!chosen[r.id] || r.status !== 'pending') chosen[r.id] = new Set(r.suggestedDutyIds)
    }
  } catch (e) {
    toast.error(e)
  } finally {
    loadingRequests.value = false
  }
}
watch(() => current.value?.id, loadRequests, { immediate: true })

const tab = ref<'pending' | 'approved' | 'rejected'>('pending')
const visible = computed(() => requests.value.filter((r) => r.status === tab.value))
const countOf = (status: EnrollmentRequest['status']) => requests.value.filter((r) => r.status === status).length

// A inscrição é a renovação do ano: quem já está na Guilda deixa as funções
// que não vierem marcadas. As que só a coordenação atribui ficam.
function droppedDuties(r: EnrollmentRequest) {
  if (!r.existingPerson || r.status !== 'pending') return []
  const keep = chosen[r.id] ?? new Set<string>()
  return r.existingPerson.dutyIds
    .map((id) => data.value?.allDuties.find((d) => d.id === id))
    .filter((d): d is Duty => !!d && !d.coordinationOnly && !keep.has(d.id))
}
const ministryName = (id: string) => data.value?.ministries.find((m) => m.id === id)?.name ?? ''
// Funções agrupadas por ministério: primeiro as áreas que a pessoa escolheu.
function groupsFor(r: EnrollmentRequest) {
  const all = (data.value?.ministries ?? [])
    .map((m) => ({ m, duties: (data.value?.duties ?? []).filter((d) => d.ministryId === m.id) }))
    .filter((g) => g.duties.length)
  // Também à vista: as áreas onde a pessoa já serve, para dar para manter o que ela já faz.
  const current = new Set(r.status === 'pending' ? (r.existingPerson?.dutyIds ?? []) : [])
  const shown = (g: { m: Ministry, duties: Duty[] }) => r.ministryIds.includes(g.m.id) || g.duties.some((d) => current.has(d.id))
  const picked = all.filter(shown)
  const others = all.filter((g) => !shown(g))
  return { picked, others }
}
function toggleDuty(requestId: string, dutyId: string) {
  // O que só a coordenação atribui e a pessoa já faz não sai pela inscrição.
  const r = requests.value.find((x) => x.id === requestId)
  const d = data.value?.duties.find((x) => x.id === dutyId)
  if (d?.coordinationOnly && r?.existingPerson?.dutyIds.includes(dutyId)) {
    toast.error(`${d.name} só a coordenação tira, em Pessoas e funções. A inscrição mantém.`)
    return
  }
  const next = new Set(chosen[requestId] ?? [])
  if (next.has(dutyId)) next.delete(dutyId)
  else next.add(dutyId)
  chosen[requestId] = next
}

const busyId = ref<string | null>(null)
async function approve(r: EnrollmentRequest) {
  const dutyIds = [...(chosen[r.id] ?? [])]
  if (!dutyIds.length) {
    toast.error('Marque pelo menos uma função antes de aprovar.')
    return
  }
  busyId.value = r.id
  try {
    const res = await capi<{ created: boolean, removedDutyIds: string[], invite: { sent: boolean, blockedReason: string | null } }>(`/enrollment-requests/${r.id}/approve`, { method: 'POST', body: { dutyIds } })
    const first = r.displayName.split(/\s+/)[0]
    const removed = res.removedDutyIds?.length ? ` Saiu de ${plural(res.removedDutyIds.length, 'função', 'funções')}.` : ''
    if (r.existingPerson?.hasAccount) toast.ok(`Funções de ${first} renovadas.${removed} Já tinha acesso, então não vai convite.`)
    else if (res.invite.sent) toast.ok(`${first} entrou na equipe.${removed} O convite foi para o WhatsApp.`)
    else toast.ok(`${first} entrou na equipe. O convite não saiu agora: veja em Mensagens.`)
    await Promise.all([loadRequests(), refresh(), refreshInfo()])
  } catch (e) {
    toast.error(e)
  } finally {
    busyId.value = null
  }
}
async function reject(r: EnrollmentRequest) {
  busyId.value = r.id
  try {
    await capi(`/enrollment-requests/${r.id}/reject`, { method: 'POST' })
    toast.ok(`Inscrição de ${r.displayName.split(/\s+/)[0]} recusada. Dá para desfazer em "Recusados".`)
    await Promise.all([loadRequests(), refresh(), refreshInfo()])
  } catch (e) {
    toast.error(e)
  } finally {
    busyId.value = null
  }
}
async function reopenRequest(r: EnrollmentRequest) {
  busyId.value = r.id
  try {
    await capi(`/enrollment-requests/${r.id}/reopen`, { method: 'POST' })
    toast.ok('A inscrição voltou para "Para aprovar".')
    tab.value = 'pending'
    await Promise.all([loadRequests(), refresh(), refreshInfo()])
  } catch (e) {
    toast.error(e)
  } finally {
    busyId.value = null
  }
}

// --- Abrir, estender, encerrar, reabrir --------------------------------------------
function defaultDeadline() {
  // Daqui a 7 dias, às 22h, no fuso da igreja.
  const d = new Date(Date.now() + 7 * 86400_000)
  return { date: localDateKey(d, tz.value), time: '22:00' }
}
const createOpen = ref(false)
const form = reactive({ title: 'Inscrição de voluntários', message: '', month: prepMonth.value as string, ...defaultDeadline() })
const monthOptions = computed(() => [0, 1, 2].map((n) => shiftMonth(currentMonth(tz.value), n)))
function openCreate() {
  Object.assign(form, { title: 'Inscrição de voluntários', message: '', month: prepMonth.value }, defaultDeadline())
  createOpen.value = true
}
const saving = ref(false)
async function createEnrollment() {
  saving.value = true
  try {
    const res = await capi<{ enrollment: Enrollment }>('/enrollments', {
      method: 'POST',
      body: { title: form.title, message: form.message || null, month: form.month || null, closesAt: zonedToIso(form.date, form.time, tz.value) },
    })
    createOpen.value = false
    selectedId.value = res.enrollment.id
    toast.ok('Inscrição aberta. Copie o link e mande no grupo.')
    await refresh()
  } catch (e) {
    toast.error(e)
  } finally {
    saving.value = false
  }
}

const deadlineOpen = ref(false)
const deadline = reactive({ date: '', time: '22:00', reopen: false })
function openDeadline(reopen: boolean) {
  if (!current.value) return
  const parts = isoToLocalParts(current.value.closesAt, tz.value)
  const future = new Date(current.value.closesAt) > new Date()
  Object.assign(deadline, future ? { date: parts.date, time: parts.time } : defaultDeadline(), { reopen })
  deadlineOpen.value = true
}
async function saveDeadline() {
  if (!current.value) return
  saving.value = true
  try {
    await capi(`/enrollments/${current.value.id}`, {
      method: 'PATCH',
      body: { closesAt: zonedToIso(deadline.date, deadline.time, tz.value), ...(deadline.reopen ? { closed: false } : {}) },
    })
    deadlineOpen.value = false
    toast.ok(deadline.reopen ? 'Inscrição reaberta.' : 'Prazo atualizado.')
    await refresh()
  } catch (e) {
    toast.error(e)
  } finally {
    saving.value = false
  }
}
const closeConfirm = ref(false)
async function closeNow() {
  if (!current.value) return
  saving.value = true
  try {
    await capi(`/enrollments/${current.value.id}`, { method: 'PATCH', body: { closed: true } })
    closeConfirm.value = false
    toast.ok('Inscrição encerrada. O link agora avisa que acabou o prazo.')
    await refresh()
  } catch (e) {
    toast.error(e)
  } finally {
    saving.value = false
  }
}

const deadlineLabel = (iso: string) => `${weekdayLong(iso, tz.value).replace('-feira', '')}, ${dayMonth(iso, tz.value)}, às ${time(iso, tz.value)}`
const groupText = computed(() => {
  const e = current.value
  if (!e) return ''
  const until = `${weekdayLong(e.closesAt, tz.value).replace('-feira', '')}, ${dayMonth(e.closesAt, tz.value)}`
  return `Quer servir na igreja? Inscreva-se até ${until} pelo link abaixo. Leva uns 2 minutos: você escolhe onde quer servir${e.monthLabel ? ` e marca os cultos de ${e.monthLabel} em que não pode` : ''}.\n\n${e.link}`
})
async function copy(text: string, done: string) {
  try {
    await navigator.clipboard.writeText(text)
    toast.ok(done)
  } catch {
    toast.error('Não consegui copiar. Selecione o texto e copie.')
  }
}

// --- Texto de cada área ---------------------------------------------------------------
const areasOpen = ref(false)
const areaText = reactive<Record<string, string>>({})
watch(() => data.value?.ministries, (ms) => {
  for (const m of ms ?? []) areaText[m.id] = m.description ?? ''
}, { immediate: true })
const savingArea = ref<string | null>(null)
async function saveArea(m: Ministry) {
  savingArea.value = m.id
  try {
    await capi(`/ministries/${m.id}`, { method: 'PATCH', body: { description: areaText[m.id]?.trim() || null } })
    toast.ok(`Texto de ${m.name} salvo.`)
    await refresh()
  } catch (e) {
    toast.error(e)
  } finally {
    savingArea.value = null
  }
}
const areasWithDuties = computed(() => (data.value?.ministries ?? []).filter((m) => (data.value?.duties ?? []).some((d) => d.ministryId === m.id && !d.coordinationOnly)))
</script>

<template>
  <div
    v-if="data"
    class="stack enroll-page"
  >
    <PageHead
      title="Inscrições"
      lede="Abra um link com prazo, mande no grupo e aprove quem se inscreveu. Ao aprovar, a pessoa entra com as funções que você marcar e recebe o convite pelo WhatsApp."
    >
      <button
        v-if="current"
        type="button"
        class="btn btn--secondary btn--sm"
        @click="openCreate"
      >
        <Icon
          name="plus"
          :weight="2"
        />Nova inscrição
      </button>
    </PageHead>

    <!-- Nenhuma inscrição ainda -->
    <div
      v-if="!current"
      class="card card--dashed stack-md"
    >
      <p class="strong">
        Nenhuma inscrição aberta ainda
      </p>
      <p class="soft">
        A galera preenche nome, WhatsApp, as áreas onde quer servir e os cultos em que não pode. Vocês aprovam e ajustam as funções.
      </p>
      <div>
        <button
          type="button"
          class="btn"
          @click="openCreate"
        >
          Abrir inscrição
        </button>
      </div>
    </div>

    <template v-else>
      <!-- Inscrição atual -->
      <section class="card card--lg stack-md">
        <div
          class="row"
          style="gap:10px;align-items:flex-start"
        >
          <div class="grow">
            <p class="caps">
              {{ current.open ? 'Aberta' : 'Encerrada' }}
            </p>
            <h2 class="h2">
              {{ current.title }}
            </h2>
            <p
              class="soft"
              style="margin-top:4px"
            >
              <template v-if="current.open">
                Recebe inscrições até {{ deadlineLabel(current.closesAt) }}.
              </template>
              <template v-else>
                Encerrou {{ current.closedAt ? deadlineLabel(current.closedAt) : deadlineLabel(current.closesAt) }}. O link avisa que acabou o prazo.
              </template>
              <template v-if="current.monthLabel">
                Pergunta os cultos de {{ current.monthLabel }}.
              </template>
            </p>
          </div>
          <span
            class="tag tag--lg"
            :class="current.open ? 'tag--ok' : ''"
          >{{ current.open ? 'Aberta' : 'Encerrada' }}</span>
        </div>

        <div
          v-if="current.open"
          class="enroll-link"
        >
          <code class="enroll-link__url">{{ current.link }}</code>
          <div
            class="row"
            style="gap:8px"
          >
            <button
              type="button"
              class="btn btn--sm"
              @click="copy(current.link, 'Link copiado.')"
            >
              Copiar link
            </button>
            <button
              type="button"
              class="btn btn--soft btn--sm"
              @click="copy(groupText, 'Texto copiado. É só colar no grupo.')"
            >
              Copiar texto para o grupo
            </button>
            <a
              :href="current.link"
              target="_blank"
              rel="noopener"
              class="btn btn--line btn--sm"
            >Ver como a galera vê</a>
          </div>
        </div>

        <div
          class="row"
          style="gap:8px"
        >
          <template v-if="current.open">
            <button
              type="button"
              class="btn btn--line btn--sm"
              @click="openDeadline(false)"
            >
              Mudar o prazo
            </button>
            <button
              type="button"
              class="btn btn--line btn--sm"
              @click="closeConfirm = true"
            >
              Encerrar agora
            </button>
          </template>
          <button
            v-else
            type="button"
            class="btn btn--sm"
            @click="openDeadline(true)"
          >
            Reabrir com novo prazo
          </button>
          <button
            type="button"
            class="link"
            style="margin-left:auto"
            @click="areasOpen = !areasOpen"
          >
            {{ areasOpen ? 'Fechar textos das áreas' : 'Texto de cada área' }}
          </button>
        </div>

        <!-- Texto que a galera lê em cada área -->
        <div
          v-if="areasOpen"
          class="stack-md divider-top"
          style="padding-top:14px"
        >
          <p class="soft small">
            É o que aparece para a pessoa escolher onde servir. Funções que só a coordenação atribui (como Sermão e Bênção) não aparecem na inscrição.
          </p>
          <div
            v-for="m in areasWithDuties"
            :key="m.id"
            class="field"
          >
            <span class="field__label">{{ m.name }}</span>
            <textarea
              v-model="areaText[m.id]"
              class="textarea"
              rows="2"
              maxlength="500"
            />
            <div
              v-if="(areaText[m.id] ?? '') !== (m.description ?? '')"
              style="margin-top:6px"
            >
              <button
                type="button"
                class="btn btn--sm"
                :disabled="savingArea === m.id"
                @click="saveArea(m)"
              >
                {{ savingArea === m.id ? 'Salvando…' : 'Salvar texto' }}
              </button>
            </div>
          </div>
        </div>

        <label
          v-if="data.enrollments.length > 1"
          class="field"
          style="max-width:360px"
        >
          <span class="field__label">Ver outra inscrição</span>
          <select
            class="select input--sm"
            :value="current.id"
            @change="selectedId = ($event.target as HTMLSelectElement).value"
          >
            <option
              v-for="e in data.enrollments"
              :key="e.id"
              :value="e.id"
            >{{ e.title }} · {{ dayMonth(e.createdAt, tz) }}{{ e.open ? ' (aberta)' : '' }}</option>
          </select>
        </label>
      </section>

      <!-- Pedidos -->
      <section class="stack-md">
        <div
          class="chips"
          role="tablist"
        >
          <button
            v-for="t in ([['pending', 'Para aprovar'], ['approved', 'Aprovados'], ['rejected', 'Recusados']] as const)"
            :key="t[0]"
            type="button"
            role="tab"
            class="chip chip--lg chip--dark"
            :aria-pressed="tab === t[0]"
            :aria-selected="tab === t[0]"
            @click="tab = t[0]"
          >
            {{ t[1] }} · {{ countOf(t[0]) }}
          </button>
        </div>

        <p
          v-if="loadingRequests && !requests.length"
          class="muted"
        >
          Carregando…
        </p>
        <div
          v-else-if="!visible.length"
          class="card card--dashed"
        >
          <p class="soft">
            <template v-if="tab === 'pending'">
              Nenhuma inscrição esperando. {{ current.open ? 'Quando alguém se inscrever, aparece aqui.' : '' }}
            </template>
            <template v-else-if="tab === 'approved'">
              Ninguém aprovado ainda.
            </template>
            <template v-else>
              Nenhuma inscrição recusada.
            </template>
          </p>
        </div>

        <article
          v-for="r in visible"
          :key="r.id"
          class="card stack-md enroll-request"
        >
          <div
            class="row"
            style="gap:12px;align-items:flex-start;flex-wrap:nowrap"
          >
            <span class="av">{{ initials(r.displayName) }}</span>
            <div class="grow">
              <h3 style="font-size:18px">
                {{ r.displayName }}
              </h3>
              <p class="muted small">
                {{ displayPhone(r.phone) }} · inscreveu-se {{ stamp(r.createdAt, tz) }}
              </p>
              <p
                v-if="r.existingPerson"
                class="small"
                style="margin-top:4px;color:var(--info)"
              >
                Já está na Guilda como {{ r.existingPerson.displayName }}. A inscrição renova as funções: fica só com as marcadas.
              </p>
              <p
                v-if="droppedDuties(r).length"
                class="small"
                style="margin-top:4px;color:var(--wait-ink)"
              >
                Ao aprovar, deixa de fazer: <strong>{{ droppedDuties(r).map((d) => d.name).join(', ') }}</strong>. Marque abaixo se deve continuar.
              </p>
            </div>
          </div>

          <div class="chips">
            <span
              v-for="id in r.ministryIds"
              :key="id"
              class="chip chip--sm chip--static chip--scheduled"
            >{{ ministryName(id) || 'área removida' }}</span>
            <span
              v-if="r.servicesInMonth"
              class="chip chip--sm chip--static"
            >{{ r.unavailableServiceIds.length ? `não pode em ${r.unavailableServiceIds.length} de ${r.servicesInMonth} cultos` : `pode em todos os ${r.servicesInMonth} cultos` }}</span>
          </div>

          <p
            v-if="r.note"
            class="note"
          >
            “{{ r.note }}”
          </p>

          <!-- Funções: marcadas pelas áreas escolhidas, ajustáveis -->
          <div
            v-if="r.status === 'pending'"
            class="stack-sm"
          >
            <p class="field__label">
              Funções que ela vai assumir
            </p>
            <div
              v-for="g in [...groupsFor(r).picked, ...(showAll[r.id] ? groupsFor(r).others : [])]"
              :key="g.m.id"
              class="enroll-duties"
            >
              <p class="caps">
                {{ g.m.name }}
              </p>
              <div class="chips">
                <button
                  v-for="d in g.duties"
                  :key="d.id"
                  type="button"
                  class="chip chip--sm"
                  :aria-pressed="chosen[r.id]?.has(d.id) ?? false"
                  :title="d.coordinationOnly ? 'Só a coordenação atribui: não vem marcada' : undefined"
                  @click="toggleDuty(r.id, d.id)"
                >
                  <Icon
                    v-if="chosen[r.id]?.has(d.id)"
                    name="check"
                    :weight="2.4"
                  />{{ d.name }}<span
                    v-if="d.coordinationOnly"
                    class="muted"
                  > · só coordenação</span>
                </button>
              </div>
            </div>
            <button
              v-if="groupsFor(r).others.length"
              type="button"
              class="link link--muted"
              style="align-self:flex-start"
              @click="showAll[r.id] = !showAll[r.id]"
            >
              {{ showAll[r.id] ? 'Esconder outras áreas' : 'Acrescentar função de outra área' }}
            </button>
          </div>

          <div
            v-if="r.status === 'pending'"
            class="row"
            style="gap:8px"
          >
            <button
              type="button"
              class="btn btn--md"
              :disabled="busyId === r.id || !(chosen[r.id]?.size)"
              @click="approve(r)"
            >
              <Icon
                name="check"
                :weight="2.2"
              />
              {{ busyId === r.id ? 'Aprovando…' : `Aprovar com ${plural(chosen[r.id]?.size ?? 0, 'função', 'funções')}` }}
            </button>
            <button
              type="button"
              class="btn btn--line btn--md"
              :disabled="busyId === r.id"
              @click="reject(r)"
            >
              Recusar
            </button>
          </div>
          <p
            v-else-if="r.status === 'approved'"
            class="small muted"
          >
            Aprovado {{ r.decidedAt ? stamp(r.decidedAt, tz) : '' }}. Funções e acesso em <NuxtLink :to="link('/coordenacao/pessoas')">
              Pessoas
            </NuxtLink>.
          </p>
          <div
            v-else
            class="row"
            style="gap:8px"
          >
            <p class="small muted grow">
              Recusado {{ r.decidedAt ? stamp(r.decidedAt, tz) : '' }}.
            </p>
            <button
              type="button"
              class="btn btn--line btn--sm"
              :disabled="busyId === r.id"
              @click="reopenRequest(r)"
            >
              Desfazer recusa
            </button>
          </div>
        </article>
      </section>
    </template>

    <!-- Abrir inscrição -->
    <Sheet
      v-model:open="createOpen"
      title="Abrir inscrição"
      lede="Você recebe um link para mandar no grupo. Dá para mudar o prazo ou reabrir depois."
    >
      <form
        class="stack-md"
        @submit.prevent="createEnrollment"
      >
        <label class="field">
          <span class="field__label">Título</span>
          <input
            v-model="form.title"
            class="input"
            maxlength="120"
          >
        </label>
        <label class="field">
          <span class="field__label">Mensagem para a galera <span class="field__opt">(opcional)</span></span>
          <textarea
            v-model="form.message"
            class="textarea"
            rows="2"
            maxlength="1000"
            placeholder="Ex.: Quer servir na Porto em 2027? Conta pra gente onde."
          />
        </label>
        <div
          class="row"
          style="flex-wrap:nowrap;gap:8px"
        >
          <label class="field grow"><span class="field__label">Prazo: dia</span><input
            v-model="form.date"
            type="date"
            class="input"
            required
          ></label>
          <label
            class="field"
            style="width:120px"
          ><span class="field__label">Hora</span><input
            v-model="form.time"
            type="time"
            class="input"
            required
          ></label>
        </div>
        <label class="field">
          <span class="field__label">Perguntar os cultos em que não pode</span>
          <select
            v-model="form.month"
            class="select"
          >
            <option
              v-for="m in monthOptions"
              :key="m"
              :value="m"
            >De {{ monthLabel(m) }}</option>
            <option value="">Não perguntar</option>
          </select>
          <span class="field__hint">Só aparecem os cultos já cadastrados nesse mês.</span>
        </label>
        <button
          class="btn"
          :disabled="saving"
        >
          {{ saving ? 'Abrindo…' : 'Abrir inscrição' }}
        </button>
      </form>
    </Sheet>

    <!-- Prazo / reabrir -->
    <Sheet
      v-model:open="deadlineOpen"
      :title="deadline.reopen ? 'Reabrir inscrição' : 'Mudar o prazo'"
      :lede="deadline.reopen ? 'O mesmo link volta a funcionar até o novo prazo. Quem já se inscreveu continua na lista.' : 'O link continua o mesmo.'"
      size="compact"
    >
      <form
        class="stack-md"
        @submit.prevent="saveDeadline"
      >
        <div
          class="row"
          style="flex-wrap:nowrap;gap:8px"
        >
          <label class="field grow"><span class="field__label">Dia</span><input
            v-model="deadline.date"
            type="date"
            class="input"
            required
          ></label>
          <label
            class="field"
            style="width:120px"
          ><span class="field__label">Hora</span><input
            v-model="deadline.time"
            type="time"
            class="input"
            required
          ></label>
        </div>
        <button
          class="btn"
          :disabled="saving"
        >
          {{ saving ? 'Salvando…' : deadline.reopen ? 'Reabrir' : 'Salvar prazo' }}
        </button>
      </form>
    </Sheet>

    <!-- Encerrar -->
    <Sheet
      v-model:open="closeConfirm"
      title="Encerrar a inscrição agora?"
      lede="O link passa a avisar que acabou o prazo. Quem já se inscreveu continua na lista, e você pode reabrir depois."
      size="compact"
    >
      <div
        class="row"
        style="gap:8px"
      >
        <button
          type="button"
          class="btn btn--dark grow"
          :disabled="saving"
          @click="closeNow"
        >
          Encerrar
        </button>
        <button
          type="button"
          class="btn btn--secondary"
          @click="closeConfirm = false"
        >
          Cancelar
        </button>
      </div>
    </Sheet>
  </div>
</template>

<style scoped>
.enroll-link { display: grid; gap: 10px; padding: 14px; border-radius: 16px; background: var(--surface-2); }
.enroll-link__url { display: block; overflow-wrap: anywhere; font-size: 15px; font-weight: 700; color: var(--ink); }
.enroll-duties { display: grid; gap: 6px; }
.av { display: grid; place-items: center; flex: none; width: 40px; height: 40px; border-radius: 50%; background: var(--accent-soft); color: var(--accent-deep); font-weight: 800; font-size: 14px; }
</style>
