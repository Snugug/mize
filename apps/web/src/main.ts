import { mount } from 'svelte';
import { installNativeBridge } from '$lib/platform/native-rpc';
import { initFocusModality } from '$lib/ui/focus-modality';
import 'virtual:mize-fonts.css';
import '$styles/tokens.css';
import '$styles/base.css';
import '$styles/controls.css';
import App from './App.svelte';

installNativeBridge();
initFocusModality();

mount(App, {
  target: document.getElementById('app')!,
});
