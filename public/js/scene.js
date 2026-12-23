// Decides, frame by frame, what the game is showing: the map, a battle, or one of the menus shown in 3D.
import { World } from './world.js';
import { Battle } from './battle.js';
import { Menu } from './menu.js';

export class Scene {
  constructor(gb) { this.gb = gb; this.world = new World(gb); this.battle = new Battle(gb, this.world); this.menu = new Menu(gb, this.world); }

  /** Call once per frame. */
  update() {
    const { world, battle, menu } = this;
    menu.update(); battle.update();
    if ((menu.active && menu.fresh) || battle.active) world.suspend(); else { world.update(); world.list = world.sprites(); }
  }

  /** 'menu', 'battle', 'world', or '' for the flat picture. A closing menu stays up until the next view is ready. */
  get view() {
    const { world, battle, menu } = this;
    if (menu.active && menu.fresh) return 'menu';
    return battle.active ? 'battle' : world.visible ? 'world' : menu.active ? 'menu' : '';
  }
}
