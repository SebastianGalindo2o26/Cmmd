export const MENUS = [
  { id: 'desayuno', nombre: 'Desayuno' },
  { id: 'almuerzo_cena', nombre: 'Almuerzo / cena' },
];
export const DEFAULT_MENU = 'almuerzo_cena';
// Clientes y datos anteriores a la separación de menús conservan su catálogo.
export const productMenus = (product) => product.menus ?? [DEFAULT_MENU];
export const inMenu = (product, menu) => productMenus(product).includes(menu);
