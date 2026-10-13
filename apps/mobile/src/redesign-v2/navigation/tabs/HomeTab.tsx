// apps/mobile/src/redesign-v2/navigation/tabs/HomeTab.tsx
//
// HomeNavigator is a DEFAULT export taking no props - it reads useServices()
// itself. A named-export-only navigator would make this re-export `undefined`
// and the tab would silently fall back to a placeholder with every test still
// green, so home-navigator.render.test.tsx mounts this file, not the navigator.
export { default } from '../../home/HomeNavigator';
