<script setup lang="ts">
// Inscrição de voluntários: página pública (sem login), aberta pelo link que a coordenação
// manda no grupo. Passos curtos: quem é você, onde quer servir, cultos em que não pode
// (se a inscrição perguntar) e o envio com a autorização do WhatsApp.
useHead({ title: 'Inscrição · Guilda', meta: [{ name: 'referrer', content: 'no-referrer' }] })
const route = useRoute()
const code = String(route.params.code)

interface Area { id: string, name: string, description: string | null, duties: string[] }
interface EnrollmentService { id: string, title: string, startsAt: string, localDate: string, time: string, location: string | null, kind: string }
interface EnrollmentInfo {
  church: { name: string, accentColor: string, hasLogo: boolean, timezone: string }
  title: string
  message: string | null
  closesAt: string
  open: boolean
  month: string | null
  monthLabel: string | null
  areas: Area[]
  services: EnrollmentService[]
}

const info = ref<EnrollmentInfo | null>(null)
const loadError = ref('')
onMounted(async () => {
  try {
    info.value = await api<EnrollmentInfo>(`/enrollments/${code}`)
  } catch (e) {
    loadError.value = apiErrorMessage(e, 'Este link de inscrição não existe. Confira com a coordenação.')
  }
})
useHead(() => ({ htmlAttrs: { style: accentStyle(info.value?.church.accentColor) } }))
const logo = computed(() => (info.value?.church.hasLogo ? `/api/v1/enrollments/${code}/logo` : null))
const tz = computed(() => info.value?.church.timezone ?? 'America/Sao_Paulo')

const name = ref('')
const phone = ref('')
const areas = ref<Set<string>>(new Set())
const unavailable = ref<Set<string>>(new Set())
const note = ref('')
const consent = ref(false)
const website = ref('')

type Step = 'who' | 'areas' | 'dates' | 'send'
const steps = computed<Step[]>(() => (info.value?.services.length ? ['who', 'areas', 'dates', 'send'] : ['who', 'areas', 'send']))
const step = ref<Step>('who')
const stepIndex = computed(() => steps.value.indexOf(step.value))
const error = ref('')
const busy = ref(false)
const done = ref<{ phoneMasked: string | null, updated: boolean } | null>(null)

function toggled(set: Set<string>, id: string) {
  const next = new Set(set)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  return next
}
const toggleArea = (id: string) => { areas.value = toggled(areas.value, id) }
const toggleService = (id: string) => { unavailable.value = toggled(unavailable.value, id) }

function validate(s: Step): string {
  if (s === 'who') {
    if (name.value.trim().length < 2) return 'Escreva seu nome.'
    if (!normalizePhoneBR(phone.value)) return 'Confira o número do WhatsApp, com DDD.'
  }
  if (s === 'areas' && !areas.value.size) return 'Escolha pelo menos uma área.'
  if (s === 'send' && !consent.value) return 'Marque a autorização para receber a escala pelo WhatsApp.'
  return ''
}

function scrollTop() {
  if (import.meta.client) window.scrollTo({ top: 0, behavior: 'smooth' })
}
function next() {
  error.value = validate(step.value)
  if (error.value) return
  step.value = steps.value[stepIndex.value + 1]!
  scrollTop()
}
function back() {
  error.value = ''
  step.value = steps.value[Math.max(0, stepIndex.value - 1)]!
  scrollTop()
}

async function submit() {
  for (const s of steps.value) {
    const message = validate(s)
    if (message) {
      step.value = s
      error.value = message
      return
    }
  }
  busy.value = true
  error.value = ''
  try {
    done.value = await api<{ phoneMasked: string | null, updated: boolean }>(`/enrollments/${code}`, {
      method: 'POST',
      body: {
        displayName: name.value.trim(),
        phone: phone.value,
        ministryIds: [...areas.value],
        unavailableServiceIds: [...unavailable.value],
        note: note.value.trim() || null,
        consent: consent.value,
        website: website.value || undefined,
      },
    })
    scrollTop()
  } catch (e) {
    error.value = apiErrorMessage(e)
  } finally {
    busy.value = false
  }
}

const deadline = computed(() => (info.value ? `${weekdayLong(info.value.closesAt, tz.value).replace('-feira', '')}, ${dayMonth(info.value.closesAt, tz.value)}, às ${time(info.value.closesAt, tz.value)}` : ''))
const chosenAreas = computed(() => (info.value?.areas ?? []).filter((a) => areas.value.has(a.id)))
const datesLabel = computed(() => {
  const total = info.value?.services.length ?? 0
  return unavailable.value.size
    ? `Não posso em ${unavailable.value.size} de ${total}`
    : `Posso em todos (${total})`
})
</script>

<template>
  <main
    id="conteudo"
    class="door door--auth"
  >
    <div class="door__auth-card">
      <header class="door__hero">
        <DoorHead
          :name="info?.church.name ?? null"
          :logo="logo"
          inverse
        />
        <h1 class="door__headline">
          <template v-if="done">
            Recebemos, {{ name.trim().split(/\s+/)[0] }}!
          </template>
          <template v-else-if="info && !info.open">
            Inscrições encerradas
          </template>
          <template v-else-if="info">
            {{ info.title }}
          </template>
          <template v-else-if="loadError">
            Inscrição indisponível
          </template>
          <template v-else>
            Carregando…
          </template>
        </h1>
        <p
          v-if="info && info.open && !done"
          class="door__lede"
        >
          {{ info.message || `Conte onde você quer servir em ${info.church.name}. Leva uns 2 minutos.` }}
        </p>
      </header>

      <div class="door__body">
        <p
          v-if="loadError"
          class="soft"
          role="alert"
        >
          {{ loadError }}
        </p>

        <div
          v-else-if="info && !info.open"
          class="stack-md"
        >
          <p class="soft">
            O prazo desta inscrição terminou. Se você ainda quer servir, fale com a coordenação da igreja: ela pode reabrir o link.
          </p>
        </div>

        <div
          v-else-if="done"
          class="stack-md enroll-done"
          role="status"
        >
          <p class="soft">
            {{ done.updated ? 'Atualizamos sua inscrição.' : 'Sua inscrição chegou para a coordenação.' }}
            Quando ela aprovar, você recebe no WhatsApp<template v-if="done.phoneMasked">
              (<strong style="color:var(--ink)">{{ done.phoneMasked }}</strong>)
            </template> um link para criar sua senha e ver suas escalas.
          </p>
          <p class="small muted">
            Mudou de ideia? É só preencher de novo com o mesmo WhatsApp até {{ deadline }}.
          </p>
        </div>

        <form
          v-else-if="info"
          class="stack-lg"
          novalidate
          @submit.prevent="step === 'send' ? submit() : next()"
        >
          <p
            class="caps"
            aria-live="polite"
          >
            Passo {{ stepIndex + 1 }} de {{ steps.length }}
          </p>
          <div
            class="enroll-progress"
            aria-hidden="true"
          >
            <i
              v-for="(s, i) in steps"
              :key="s"
              :class="{ on: i <= stepIndex }"
            />
          </div>

          <!-- 1. Quem é você -->
          <section
            v-if="step === 'who'"
            class="stack-md"
          >
            <h2 class="h2">
              Quem é você?
            </h2>
            <label class="field">
              <span class="field__label">Seu nome</span>
              <input
                v-model="name"
                class="input input--lg"
                autocomplete="name"
                maxlength="120"
                placeholder="Como a igreja te chama"
              >
            </label>
            <label class="field">
              <span class="field__label">Seu WhatsApp</span>
              <PhoneInput
                v-model="phone"
                class="input--lg"
              />
              <span class="field__hint">É por ele que chegam a escala e os lembretes.</span>
            </label>
            <label
              class="sr-only"
              aria-hidden="true"
            >
              Deixe em branco
              <input
                v-model="website"
                tabindex="-1"
                autocomplete="off"
              >
            </label>
          </section>

          <!-- 2. Onde quer servir -->
          <section
            v-else-if="step === 'areas'"
            class="stack-md"
          >
            <div>
              <h2 class="h2">
                Onde você quer servir?
              </h2>
              <p
                class="soft"
                style="margin-top:6px"
              >
                Toque em quantas áreas quiser. A coordenação confere e te encaixa nas funções.
              </p>
            </div>
            <div
              class="enroll-areas"
              role="group"
              aria-label="Áreas"
            >
              <button
                v-for="area in info.areas"
                :key="area.id"
                type="button"
                class="enroll-area"
                :class="{ 'enroll-area--on': areas.has(area.id) }"
                :aria-pressed="areas.has(area.id)"
                @click="toggleArea(area.id)"
              >
                <span class="enroll-area__check">
                  <Icon
                    v-if="areas.has(area.id)"
                    name="check"
                    :weight="2.4"
                  />
                </span>
                <span class="enroll-area__copy">
                  <span class="enroll-area__name">{{ area.name }}</span>
                  <span
                    v-if="area.description"
                    class="enroll-area__text"
                  >{{ area.description }}</span>
                </span>
              </button>
            </div>
          </section>

          <!-- 3. Cultos em que não pode -->
          <section
            v-else-if="step === 'dates'"
            class="stack-md"
          >
            <div>
              <h2 class="h2">
                {{ info.monthLabel }}: em quais cultos você não pode?
              </h2>
              <p
                class="soft"
                style="margin-top:6px"
              >
                Toque só nos dias que não dá. Nada marcado = pode em todos.
              </p>
            </div>
            <div
              class="availability-list"
              role="group"
              :aria-label="`Cultos de ${info.monthLabel}`"
            >
              <button
                v-for="service in info.services"
                :key="service.id"
                type="button"
                class="availability-row"
                :class="{ 'availability-row--no': unavailable.has(service.id) }"
                :aria-pressed="unavailable.has(service.id)"
                @click="toggleService(service.id)"
              >
                <DateTile
                  :date="service.startsAt"
                  :tz="tz"
                  :accent="unavailable.has(service.id)"
                />
                <span class="availability-row__copy">
                  <span class="availability-row__title">{{ service.title }}</span>
                  <span class="availability-row__sub">{{ hhmm(service.time) }}<template v-if="service.location"> · {{ service.location }}</template></span>
                </span>
                <span
                  class="availability-row__state"
                  :class="unavailable.has(service.id) ? 'availability-row__state--no' : 'availability-row__state--yes'"
                >{{ unavailable.has(service.id) ? 'Não posso' : 'Posso' }}</span>
              </button>
            </div>
          </section>

          <!-- 4. Conferir e enviar -->
          <section
            v-else
            class="stack-md"
          >
            <h2 class="h2">
              Confira e envie
            </h2>
            <dl class="enroll-summary">
              <div>
                <dt>Nome</dt>
                <dd>{{ name.trim() }} · {{ phone }}</dd>
              </div>
              <div>
                <dt>Áreas</dt>
                <dd>{{ chosenAreas.map((a) => a.name).join(', ') }}</dd>
              </div>
              <div v-if="info.services.length">
                <dt>{{ info.monthLabel }}</dt>
                <dd>{{ datesLabel }}</dd>
              </div>
            </dl>
            <label class="field">
              <span class="field__label">Quer contar algo para a coordenação? <span class="field__opt">(opcional)</span></span>
              <textarea
                v-model="note"
                class="textarea"
                maxlength="500"
                rows="2"
                placeholder="Ex.: prefiro servir junto com meu esposo"
              />
            </label>
            <label class="enroll-consent">
              <input
                v-model="consent"
                type="checkbox"
              >
              <span>Autorizo a igreja a me mandar a escala, os lembretes e os avisos de culto pelo WhatsApp. Só mensagens individuais, sem grupos.</span>
            </label>
          </section>

          <p
            v-if="error"
            class="form-error"
            role="alert"
          >
            {{ error }}
          </p>

          <div class="enroll-actions">
            <button
              v-if="stepIndex > 0"
              type="button"
              class="btn btn--secondary"
              @click="back"
            >
              Voltar
            </button>
            <button
              class="btn grow"
              :disabled="busy"
            >
              <template v-if="step === 'send'">
                {{ busy ? 'Enviando…' : 'Enviar inscrição' }}
              </template>
              <template v-else-if="step === 'dates'">
                Continuar · {{ datesLabel.toLowerCase() }}
              </template>
              <template v-else>
                Continuar
              </template>
            </button>
          </div>
          <p
            class="muted"
            style="font-size:13px;text-align:center"
          >
            Inscrições até {{ deadline }}.
          </p>
        </form>
      </div>
    </div>
  </main>
</template>

<style scoped>
.enroll-progress { display: grid; grid-auto-flow: column; gap: 6px; margin-top: -8px; }
.enroll-progress i { height: 5px; border-radius: 99px; background: var(--line); }
.enroll-progress i.on { background: var(--accent); }
.enroll-areas { display: grid; gap: 10px; }
.enroll-area { display: flex; gap: 12px; align-items: flex-start; width: 100%; padding: 14px; border: 1.5px solid var(--line); border-radius: 16px; background: #fff; color: var(--ink); text-align: left; }
.enroll-area:hover { border-color: var(--accent-mid); }
.enroll-area--on { border-color: var(--accent); background: var(--accent-soft); }
.enroll-area__check { display: grid; place-items: center; flex: none; width: 26px; height: 26px; margin-top: 1px; border: 2px solid var(--control); border-radius: 8px; background: #fff; color: var(--accent-ink); }
.enroll-area--on .enroll-area__check { border-color: var(--accent); background: var(--accent); }
.enroll-area__check svg { width: 16px; height: 16px; }
.enroll-area__copy { display: block; min-width: 0; }
.enroll-area__name { display: block; font-weight: 800; font-size: 16.5px; }
.enroll-area__text { display: block; margin-top: 4px; color: var(--ink-3); font-size: 14.5px; line-height: 1.45; }
.enroll-summary { display: grid; gap: 10px; margin: 0; padding: 14px 16px; border-radius: 16px; background: var(--surface-2); }
.enroll-summary dt { font-size: 12.5px; font-weight: 800; color: var(--muted-2); text-transform: uppercase; letter-spacing: .06em; }
.enroll-summary dd { margin: 2px 0 0; font-weight: 700; }
.enroll-consent { display: flex; gap: 12px; align-items: flex-start; padding: 14px; border: 1.5px solid var(--line); border-radius: 16px; font-size: 15px; line-height: 1.45; cursor: pointer; }
.enroll-consent input { flex: none; width: 22px; height: 22px; margin-top: 1px; accent-color: var(--accent); }
.enroll-actions { display: flex; gap: 10px; }
</style>
