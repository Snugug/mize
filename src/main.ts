import { mount } from 'svelte';
import { initFocusModality } from '$lib/ui/focus-modality';
import '$styles/tokens.css';
import '$styles/base.css';
import '$styles/controls.css';
import App from './App.svelte';

initFocusModality();

mount(App, {
  target: document.getElementById('app')!,
});
