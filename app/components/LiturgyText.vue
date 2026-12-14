<script setup lang="ts">
import type { LiturgyPara } from '~/types'

// Texto de uma parte do culto, como o Liturgics manda: rubricas em itálico, falas de quem
// conduz em texto normal e as do povo em negrito, com "Todos:" na frente.
defineProps<{ paragraphs: LiturgyPara[] }>()
</script>

<template>
  <div class="liturgy-text">
    <template
      v-for="(p, i) in paragraphs"
      :key="i"
    >
      <p
        v-if="p.kind === 'sub'"
        class="caps liturgy-text__sub"
      >
        {{ p.text }}
      </p>
      <p
        v-else-if="p.kind === 'rubric'"
        class="liturgy-text__rubric"
      >
        {{ p.text }}
      </p>
      <p
        v-else-if="p.voice === 'people'"
        class="liturgy-text__people"
      >
        <strong>Todos: </strong><template
          v-for="(line, j) in p.lines"
          :key="j"
        >
          <strong>{{ line }}</strong><br v-if="j < p.lines.length - 1">
        </template>
      </p>
      <p v-else>
        <template
          v-for="(line, j) in p.lines"
          :key="j"
        >
          {{ line }}<br v-if="j < p.lines.length - 1">
        </template>
      </p>
    </template>
  </div>
</template>
