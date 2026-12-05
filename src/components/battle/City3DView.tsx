import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";

import type { BattleUnit } from "@/game/battle/types";
import { WORLD_H, WORLD_W } from "@/game/battle/world";

import { BattleJoystick } from "./BattleJoystick";

const FIELD_HALF_X = 56;
const FIELD_HALF_Z = 40;

const toX = (wx: number) => (wx / WORLD_W - 0.5) * FIELD_HALF_X * 2;
const toZ = (wy: number) => (wy / WORLD_H - 0.5) * FIELD_HALF_Z * 2;

interface City3DViewProps {
  hero: BattleUnit;
  units: BattleUnit[];
  cityName?: string;
  onDrive: (dx: number, dy: number) => void;
  onExit: () => void;
}

function seeded(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function cityGroundTexture() {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#24352f";
  ctx.fillRect(0, 0, 512, 512);

  // Quarteirões: manchas irregulares de concreto entre as ruas.
  const rand = seeded(81);
  for (let i = 0; i < 90; i++) {
    const w = 18 + rand() * 42;
    const h = 18 + rand() * 42;
    ctx.fillStyle = rand() > 0.5 ? "#2d4037" : "#293a32";
    ctx.fillRect(rand() * 512, rand() * 512, w, h);
  }

  // Ruas principais e vielas.
  ctx.strokeStyle = "#0e1512";
  ctx.lineWidth = 18;
  for (let x = 32; x < 512; x += 128) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, 512);
    ctx.stroke();
  }
  ctx.lineWidth = 12;
  for (let y = 48; y < 512; y += 112) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(512, y);
    ctx.stroke();
  }

  // Faixas centrais discretas.
  ctx.strokeStyle = "rgba(230, 220, 190, 0.18)";
  ctx.lineWidth = 2;
  ctx.setLineDash([12, 14]);
  for (let x = 32; x < 512; x += 128) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, 512);
    ctx.stroke();
  }
  ctx.setLineDash([]);

  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(3, 2);
  texture.anisotropy = 2;
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function skyGradientTexture() {
  const canvas = document.createElement("canvas");
  canvas.width = 32;
  canvas.height = 512;
  const ctx = canvas.getContext("2d")!;
  const gradient = ctx.createLinearGradient(0, 0, 0, 512);
  gradient.addColorStop(0, "#07131f");
  gradient.addColorStop(0.32, "#142b3d");
  gradient.addColorStop(0.56, "#1f3646");
  gradient.addColorStop(0.72, "#c08b63");
  gradient.addColorStop(1, "#1c2420");
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 32, 512);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function makeLabel(text: string, color: string) {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "oklch(0.08 0.01 80 / 0.82)";
  ctx.fillRect(0, 28, 512, 72);
  ctx.strokeStyle = color;
  ctx.lineWidth = 3;
  ctx.strokeRect(0, 28, 512, 72);
  ctx.font = "bold 30px monospace";
  ctx.fillStyle = color;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, 256, 64);
  const texture = new THREE.CanvasTexture(canvas);
  const sprite = new THREE.Sprite(
    new THREE.SpriteMaterial({ map: texture, transparent: true, depthWrite: false }),
  );
  sprite.scale.set(16, 4, 1);
  return sprite;
}

function addCityBase(scene: THREE.Scene, sign: -1 | 1, color: string, label: string) {
  const group = new THREE.Group();
  const x = sign * (FIELD_HALF_X + 3);
  const stone = new THREE.MeshStandardMaterial({
    color: sign < 0 ? 0x25343a : 0x3a2928,
    roughness: 0.78,
    metalness: 0.18,
  });
  const glow = new THREE.MeshStandardMaterial({
    color,
    emissive: new THREE.Color(color),
    emissiveIntensity: 1.4,
    roughness: 0.4,
  });

  // Plataforma da cidade, no lugar do gol.
  const platform = new THREE.Mesh(new THREE.BoxGeometry(12, 0.7, 34), stone);
  platform.position.set(x, 0.35, 0);
  platform.receiveShadow = true;
  group.add(platform);

  const towerHeights = [8, 13, 8];
  towerHeights.forEach((height, index) => {
    const tower = new THREE.Mesh(new THREE.BoxGeometry(6, height, 6), stone);
    tower.position.set(x - sign * 1.5, height / 2 + 0.7, (index - 1) * 10);
    tower.castShadow = true;
    tower.receiveShadow = true;
    group.add(tower);

    const crown = new THREE.Mesh(new THREE.BoxGeometry(6.4, 0.5, 6.4), glow);
    crown.position.set(tower.position.x, height + 0.95, tower.position.z);
    group.add(crown);

    // Janelas acesas, viradas para o campo.
    for (let row = 0; row < Math.floor(height / 2); row++) {
      for (let col = -1; col <= 1; col++) {
        const window = new THREE.Mesh(
          new THREE.BoxGeometry(0.05, 0.42, 0.62),
          new THREE.MeshBasicMaterial({ color: 0xffd38a }),
        );
        window.position.set(
          tower.position.x - sign * 3.03,
          1.5 + row * 2,
          tower.position.z + col * 1.5,
        );
        group.add(window);
      }
    }
  });

  // Portão/portal: a "cidade" que substitui o gol.
  for (const z of [-6.5, 6.5]) {
    const pillar = new THREE.Mesh(new THREE.BoxGeometry(2, 9, 2), stone);
    pillar.position.set(x + sign * 3.5, 4.5, z);
    pillar.castShadow = true;
    group.add(pillar);
  }
  const lintel = new THREE.Mesh(new THREE.BoxGeometry(2.2, 1.2, 15), stone);
  lintel.position.set(x + sign * 3.5, 9.3, 0);
  group.add(lintel);
  const gateGlow = new THREE.Mesh(new THREE.BoxGeometry(0.25, 6.8, 10.5), glow);
  gateGlow.position.set(x + sign * 4.6, 3.6, 0);
  group.add(gateGlow);

  // Feixe vertical: o jogador enxerga a cidade-alvo de longe.
  const beam = new THREE.Mesh(
    new THREE.CylinderGeometry(0.45, 0.45, 26, 8),
    new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.22,
      depthWrite: false,
    }),
  );
  beam.position.set(x, 13, 0);
  group.add(beam);

  const ring = new THREE.Mesh(
    new THREE.RingGeometry(6, 6.35, 48),
    new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.72,
      side: THREE.DoubleSide,
    }),
  );
  ring.rotation.x = -Math.PI / 2;
  ring.position.set(sign * (FIELD_HALF_X - 1), 0.06, 0);
  group.add(ring);

  const banner = makeLabel(label, color);
  banner.position.set(x, 16, 0);
  group.add(banner);

  scene.add(group);
}

const facadeCache = new Map<string, THREE.MeshStandardMaterial>();
const roofMaterial = new THREE.MeshStandardMaterial({
  color: 0x1a2020,
  roughness: 0.9,
  metalness: 0.1,
});

function facadeMaterial(color: number, floors = 6) {
  const key = `${color}:${floors}`;
  const cached = facadeCache.get(key);
  if (cached) return cached;

  const rand = seeded(color ^ 0x9e3779b9);
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext("2d")!;
  const hex = `#${color.toString(16).padStart(6, "0")}`;
  ctx.fillStyle = hex;
  ctx.fillRect(0, 0, 256, 256);

  // Concreto: variação sutil e juntas de pavimento.
  for (let i = 0; i < 90; i++) {
    ctx.fillStyle = `rgba(255,255,255,${0.015 + rand() * 0.035})`;
    ctx.fillRect(rand() * 256, rand() * 256, 2 + rand() * 18, 2 + rand() * 10);
  }
  ctx.strokeStyle = "rgba(0,0,0,0.22)";
  ctx.lineWidth = 1;
  for (let y = 0; y < 256; y += 34) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(256, y);
    ctx.stroke();
  }

  const lit: { x: number; y: number; w: number; h: number; warm: boolean }[] = [];
  const cols = 6;
  const rows = floors;
  const cellW = 256 / cols;
  const cellH = 256 / rows;
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const w = cellW * 0.42;
      const h = cellH * 0.28;
      const x = col * cellW + (cellW - w) / 2;
      const y = row * cellH + (cellH - h) / 2;
      const isLit = rand() > 0.5;
      ctx.fillStyle = isLit ? (rand() > 0.25 ? "#ffd28a" : "#b9e7ff") : "rgba(10, 18, 22, 0.82)";
      ctx.fillRect(x, y, w, h);
      ctx.fillStyle = "rgba(0,0,0,0.35)";
      ctx.fillRect(x, y, w, 1.5);
      if (isLit) lit.push({ x, y, w, h, warm: rand() > 0.25 });
    }
  }

  const emissive = document.createElement("canvas");
  emissive.width = 256;
  emissive.height = 256;
  const ectx = emissive.getContext("2d")!;
  ectx.fillStyle = "#000";
  ectx.fillRect(0, 0, 256, 256);
  for (const win of lit) {
    ectx.fillStyle = win.warm ? "#ffbd63" : "#8fdcff";
    ectx.fillRect(win.x, win.y, win.w, win.h);
  }

  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  const emissiveMap = new THREE.CanvasTexture(emissive);
  emissiveMap.colorSpace = THREE.SRGBColorSpace;

  const material = new THREE.MeshStandardMaterial({
    map,
    emissive: 0xffffff,
    emissiveMap,
    emissiveIntensity: 1.25,
    roughness: 0.64,
    metalness: 0.24,
    envMapIntensity: 0.9,
  });
  facadeCache.set(key, material);
  return material;
}

function asphaltTexture() {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext("2d")!;
  const rand = seeded(1907);
  ctx.fillStyle = "#252a29";
  ctx.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 7000; i++) {
    const g = 25 + Math.floor(rand() * 45);
    ctx.fillStyle = `rgba(${g},${g + 2},${g},${0.2 + rand() * 0.4})`;
    ctx.fillRect(rand() * 512, rand() * 512, 1 + rand() * 2, 1 + rand() * 2);
  }
  ctx.strokeStyle = "rgba(0,0,0,0.5)";
  ctx.lineWidth = 1.2;
  for (let i = 0; i < 18; i++) {
    ctx.beginPath();
    let x = rand() * 512;
    let y = rand() * 512;
    ctx.moveTo(x, y);
    for (let k = 0; k < 4; k++) {
      x += (rand() - 0.5) * 70;
      y += (rand() - 0.5) * 70;
      ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(10, 3);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

function paverTexture() {
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext("2d")!;
  const rand = seeded(4401);
  ctx.fillStyle = "#6b736d";
  ctx.fillRect(0, 0, 256, 256);
  for (let y = 0; y < 256; y += 32) {
    for (let x = 0; x < 256; x += 32) {
      const g = 92 + Math.floor(rand() * 28);
      ctx.fillStyle = `rgb(${g},${g + 4},${g})`;
      ctx.fillRect(x + 1, y + 1, 30, 30);
    }
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(8, 2);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function makeTree(rand: () => number) {
  const group = new THREE.Group();
  const trunk = new THREE.Mesh(
    new THREE.CylinderGeometry(0.1, 0.17, 1.5, 7),
    new THREE.MeshStandardMaterial({ color: 0x4a3524, roughness: 0.95 }),
  );
  trunk.position.y = 0.75;
  group.add(trunk);
  const foliageColors = [0x2d5c3a, 0x376a42, 0x244d31];
  for (let i = 0; i < 3; i++) {
    const foliage = new THREE.Mesh(
      new THREE.IcosahedronGeometry(0.55 + rand() * 0.35, 0),
      new THREE.MeshStandardMaterial({
        color: foliageColors[i % foliageColors.length]!,
        roughness: 0.95,
        flatShading: true,
      }),
    );
    foliage.position.set((rand() - 0.5) * 0.55, 1.55 + rand() * 0.8, (rand() - 0.5) * 0.55);
    foliage.castShadow = true;
    group.add(foliage);
  }
  group.traverse((node) => {
    if (node instanceof THREE.Mesh) {
      node.castShadow = true;
      node.receiveShadow = true;
    }
  });
  return group;
}

function makeCar(color: number) {
  const group = new THREE.Group();
  const paint = new THREE.MeshStandardMaterial({
    color,
    roughness: 0.32,
    metalness: 0.55,
    envMapIntensity: 1.2,
  });
  const glass = new THREE.MeshStandardMaterial({
    color: 0x182b33,
    roughness: 0.18,
    metalness: 0.6,
  });
  const body = new THREE.Mesh(new RoundedBoxGeometry(3.1, 0.62, 1.5, 3, 0.16), paint);
  body.position.y = 0.58;
  group.add(body);
  const cabin = new THREE.Mesh(new RoundedBoxGeometry(1.5, 0.55, 1.32, 3, 0.12), glass);
  cabin.position.set(-0.12, 1.05, 0);
  group.add(cabin);
  const wheelMat = new THREE.MeshStandardMaterial({ color: 0x0b0e0e, roughness: 0.85 });
  for (const x of [-1.02, 1.02]) {
    for (const z of [-0.7, 0.7]) {
      const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, 0.18, 12), wheelMat);
      wheel.rotation.x = Math.PI / 2;
      wheel.position.set(x, 0.32, z);
      group.add(wheel);
    }
  }
  const headlightMat = new THREE.MeshStandardMaterial({
    color: 0xfff2cf,
    emissive: 0xffd08a,
    emissiveIntensity: 1.8,
  });
  for (const z of [-0.45, 0.45]) {
    const light = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.16, 0.28), headlightMat);
    light.position.set(1.56, 0.6, z);
    group.add(light);
  }
  group.traverse((node) => {
    if (node instanceof THREE.Mesh) {
      node.castShadow = true;
      node.receiveShadow = true;
    }
  });
  return group;
}

function addCityBlocks(scene: THREE.Scene) {
  const rand = seeded(2027);
  const palette = [0x4a5a5e, 0x51605f, 0x5a5b5b, 0x445653, 0x5c5148];

  for (let row = 0; row < 12; row++) {
    const baseX = -FIELD_HALF_X + 7 + row * 8.6;
    for (const side of [-1, 1]) {
      if (rand() < 0.12) continue;
      const x = baseX + (rand() - 0.5) * 2.6;
      const z = side * (17 + rand() * 7);
      if (Math.abs(x) > FIELD_HALF_X - 8) continue;
      const w = 2.4 + rand() * 3.1;
      const d = 2.3 + rand() * 3.0;
      const h = 2.2 + rand() * 7.2;
      const color = palette[Math.floor(rand() * palette.length)]!;
      const floors = Math.max(3, Math.min(12, Math.round(h / 0.95)));
      const facade = facadeMaterial(color, floors);
      const building = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), [
        facade,
        facade,
        roofMaterial,
        roofMaterial,
        facade,
        facade,
      ]);
      building.position.set(x, h / 2, z);
      building.castShadow = true;
      building.receiveShadow = true;
      scene.add(building);

      // Recuo no topo: silhueta de arranha-céu, não uma caixa só.
      if (h > 4.2) {
        const setbackH = 1.1 + rand() * 2.4;
        const setback = new THREE.Mesh(new THREE.BoxGeometry(w * 0.62, setbackH, d * 0.62), facade);
        setback.position.set(x, h + setbackH / 2, z);
        setback.castShadow = true;
        setback.receiveShadow = true;
        scene.add(setback);
        const parapet = new THREE.Mesh(
          new THREE.BoxGeometry(w * 0.7, 0.18, d * 0.7),
          new THREE.MeshStandardMaterial({ color: 0x202827, roughness: 0.9 }),
        );
        parapet.position.set(x, h + setbackH + 0.1, z);
        scene.add(parapet);
      } else {
        const parapet = new THREE.Mesh(
          new THREE.BoxGeometry(w * 1.02, 0.16, d * 1.02),
          new THREE.MeshStandardMaterial({ color: 0x202827, roughness: 0.9 }),
        );
        parapet.position.set(x, h + 0.08, z);
        scene.add(parapet);
      }

      // Telhado: caixa d'água, ar-condicionado e antena.
      const tank = new THREE.Mesh(
        new THREE.CylinderGeometry(0.35, 0.35, 0.7, 10),
        new THREE.MeshStandardMaterial({ color: 0x2c3332, roughness: 0.75 }),
      );
      tank.position.set(x + (rand() - 0.5) * w * 0.4, h + 1.4, z + (rand() - 0.5) * d * 0.4);
      scene.add(tank);
      if (rand() > 0.55) {
        const antenna = new THREE.Mesh(
          new THREE.CylinderGeometry(0.03, 0.03, 1.6, 5),
          new THREE.MeshStandardMaterial({ color: 0x121919 }),
        );
        antenna.position.set(x, h + 2.2, z);
        scene.add(antenna);
        const tip = new THREE.Mesh(
          new THREE.SphereGeometry(0.09, 6, 6),
          new THREE.MeshBasicMaterial({ color: 0xff4d4d }),
        );
        tip.position.set(x, h + 3.0, z);
        scene.add(tip);
      }

      // Toldo da loja, voltado para a avenida.
      const awning = new THREE.Mesh(
        new THREE.BoxGeometry(w * 0.72, 0.1, 0.9),
        new THREE.MeshStandardMaterial({
          color: rand() > 0.5 ? 0x8a3f33 : 0x285a62,
          roughness: 0.8,
        }),
      );
      awning.position.set(x, 1.7, z - side * (d / 2 + 0.5));
      scene.add(awning);
      const shop = new THREE.Mesh(
        new THREE.PlaneGeometry(w * 0.58, 1.0),
        new THREE.MeshBasicMaterial({
          color: rand() > 0.35 ? 0xffd08a : 0xa9e5ff,
          transparent: true,
          opacity: 0.82,
        }),
      );
      shop.position.set(x, 1.05, z - side * (d / 2 + 0.03));
      shop.rotation.y = side > 0 ? Math.PI : 0;
      scene.add(shop);

      const balconyMat = new THREE.MeshStandardMaterial({ color: 0x2a3231, roughness: 0.85 });
      for (let floor = 1; floor < Math.min(floors, 8); floor += 2) {
        if (rand() < 0.35) continue;
        const balcony = new THREE.Mesh(new THREE.BoxGeometry(w * 0.86, 0.08, 0.55), balconyMat);
        balcony.position.set(x, 0.85 + floor * 0.95, z - side * (d / 2 + 0.28));
        balcony.castShadow = true;
        scene.add(balcony);
      }
      if (rand() > 0.66) {
        const neonColor = rand() > 0.5 ? 0xff4f7d : 0x4fe0ff;
        const neon = new THREE.Mesh(
          new THREE.BoxGeometry(0.16, 1.9, 0.5),
          new THREE.MeshStandardMaterial({
            color: neonColor,
            emissive: new THREE.Color(neonColor),
            emissiveIntensity: 3.4,
            roughness: 0.4,
          }),
        );
        neon.position.set(x + (rand() > 0.5 ? 1 : -1) * w * 0.32, 2.9, z - side * (d / 2 + 0.3));
        scene.add(neon);
      }
    }
  }

  // Asfalto com textura e calçadas de concreto.
  const road = new THREE.Mesh(
    new THREE.PlaneGeometry(FIELD_HALF_X * 2 - 8, 23),
    new THREE.MeshStandardMaterial({
      map: asphaltTexture(),
      roughness: 0.58,
      metalness: 0.18,
      envMapIntensity: 0.9,
    }),
  );
  road.rotation.x = -Math.PI / 2;
  road.position.set(0, 0.02, 0);
  road.receiveShadow = true;
  scene.add(road);

  const sidewalkMat = new THREE.MeshStandardMaterial({
    map: paverTexture(),
    roughness: 0.9,
    metalness: 0.04,
  });
  const curbMat = new THREE.MeshStandardMaterial({ color: 0x7c837c, roughness: 0.9 });
  for (const side of [-1, 1]) {
    const sidewalk = new THREE.Mesh(
      new THREE.BoxGeometry(FIELD_HALF_X * 2 - 8, 0.16, 4.2),
      sidewalkMat,
    );
    sidewalk.position.set(0, 0.08, side * 14.2);
    sidewalk.receiveShadow = true;
    scene.add(sidewalk);
    const curb = new THREE.Mesh(new THREE.BoxGeometry(FIELD_HALF_X * 2 - 8, 0.22, 0.22), curbMat);
    curb.position.set(0, 0.11, side * 12.15);
    curb.receiveShadow = true;
    scene.add(curb);
    const lane = new THREE.Mesh(
      new THREE.BoxGeometry(FIELD_HALF_X * 2 - 10, 0.02, 0.12),
      new THREE.MeshBasicMaterial({ color: 0xb7a76d }),
    );
    lane.position.set(0, 0.05, side * 8);
    scene.add(lane);
  }

  // Faixas centrais, travessias e bueiros.
  const dashMat = new THREE.MeshBasicMaterial({ color: 0xc6b77d });
  for (let x = -FIELD_HALF_X + 10; x < FIELD_HALF_X - 10; x += 6) {
    const dash = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.02, 0.22), dashMat);
    dash.position.set(x, 0.05, 0);
    scene.add(dash);
  }
  for (const x of [-30, 0, 30]) {
    for (let z = -9; z <= 9; z += 2.4) {
      const stripe = new THREE.Mesh(
        new THREE.BoxGeometry(2.4, 0.02, 1.1),
        new THREE.MeshBasicMaterial({ color: 0xd6d0b8 }),
      );
      stripe.position.set(x, 0.055, z);
      scene.add(stripe);
    }
  }

  // Árvores e carros estacionados dão escala de cidade.
  for (let x = -FIELD_HALF_X + 12; x < FIELD_HALF_X - 10; x += 10) {
    for (const side of [-1, 1]) {
      if (rand() < 0.28) continue;
      const tree = makeTree(rand);
      tree.position.set(x + (rand() - 0.5) * 2, 0.1, side * 13.8);
      scene.add(tree);
    }
  }
  const carColors = [0x8c2f2f, 0x2f5c8c, 0x555b5c, 0xb08a3e, 0x2f6b4f];
  for (let x = -FIELD_HALF_X + 16; x < FIELD_HALF_X - 12; x += 18) {
    const side = rand() > 0.5 ? 1 : -1;
    const car = makeCar(carColors[Math.floor(rand() * carColors.length)]!);
    car.position.set(x, 0.08, side * 10.2);
    car.rotation.y = rand() > 0.5 ? 0 : Math.PI;
    scene.add(car);
  }

  // Postes com luz real: o facho aparece no asfalto e nas fachadas.
  const poleMat = new THREE.MeshStandardMaterial({ color: 0x101818, roughness: 0.8 });
  const lampMat = new THREE.MeshStandardMaterial({
    color: 0xffc46b,
    emissive: new THREE.Color(0xffa63d),
    emissiveIntensity: 3.2,
  });
  for (let x = -FIELD_HALF_X + 10; x < FIELD_HALF_X - 10; x += 14) {
    for (const z of [-11.5, 11.5]) {
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.11, 3.8, 8), poleMat);
      pole.position.set(x, 1.9, z);
      pole.castShadow = true;
      scene.add(pole);
      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.06, 0.06), poleMat);
      arm.position.set(x - 0.3, 3.75, z);
      scene.add(arm);
      const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.2, 10, 10), lampMat);
      lamp.position.set(x - 0.62, 3.68, z);
      scene.add(lamp);
    }
  }
  for (const x of [-28, 0, 28]) {
    const light = new THREE.PointLight(0xffb86b, 12, 22, 2);
    light.position.set(x, 4.2, 9);
    scene.add(light);
  }
}

function addStars(scene: THREE.Scene) {
  const rand = seeded(991);
  const positions: number[] = [];
  for (let i = 0; i < 420; i++) {
    const theta = rand() * Math.PI * 2;
    const phi = Math.acos(0.18 + rand() * 0.8);
    const radius = 260;
    positions.push(
      radius * Math.sin(phi) * Math.cos(theta),
      radius * Math.cos(phi) + 26,
      radius * Math.sin(phi) * Math.sin(theta),
    );
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  const material = new THREE.PointsMaterial({
    color: 0xdce9ff,
    size: 2.1,
    sizeAttenuation: false,
    transparent: true,
    opacity: 0.72,
    depthWrite: false,
    fog: false,
  });
  scene.add(new THREE.Points(geometry, material));
}

function addOutskirts(scene: THREE.Scene) {
  const rand = seeded(771);
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(620, 620),
    new THREE.MeshStandardMaterial({ color: 0x18211f, roughness: 1 }),
  );
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -0.08;
  ground.receiveShadow = true;
  scene.add(ground);

  const colors = [0x2a3438, 0x333d40, 0x3a3b3b, 0x2d3735];
  for (let i = 0; i < 34; i++) {
    const side = rand() > 0.5 ? 1 : -1;
    const x = side * (FIELD_HALF_X + 14 + rand() * 46);
    const z = (rand() - 0.5) * 130;
    const w = 5 + rand() * 8;
    const d = 5 + rand() * 8;
    const h = 8 + rand() * 24;
    const tower = new THREE.Mesh(
      new THREE.BoxGeometry(w, h, d),
      facadeMaterial(colors[Math.floor(rand() * colors.length)]!, 10 + Math.floor(rand() * 4)),
    );
    tower.position.set(x, h / 2 - 0.08, z);
    scene.add(tower);
    const crown = new THREE.Mesh(
      new THREE.BoxGeometry(w * 0.55, 0.3, d * 0.55),
      new THREE.MeshBasicMaterial({ color: 0xff5d6c }),
    );
    crown.position.set(x, h + 0.1, z);
    scene.add(crown);
  }
}

function makeRobot(color: string, hero: boolean) {
  const group = new THREE.Group();
  const shell = new THREE.MeshStandardMaterial({
    color,
    roughness: 0.28,
    metalness: 0.72,
    envMapIntensity: 1.25,
  });
  const armor = new THREE.MeshStandardMaterial({
    color: new THREE.Color(color).multiplyScalar(0.62),
    roughness: 0.36,
    metalness: 0.68,
  });
  const dark = new THREE.MeshStandardMaterial({ color: 0x11181a, roughness: 0.55, metalness: 0.4 });
  const eye = new THREE.MeshStandardMaterial({
    color: hero ? 0x9ffcff : 0xffd48a,
    emissive: new THREE.Color(hero ? 0x35e8ff : 0xffb84d),
    emissiveIntensity: 2.8,
    roughness: 0.2,
  });

  const body = new THREE.Mesh(new RoundedBoxGeometry(1.08, 1.15, 0.82, 3, 0.1), shell);
  body.position.y = 1.12;
  group.add(body);
  const chest = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.46, 0.06), armor);
  chest.position.set(0.02, 1.2, 0.44);
  group.add(chest);
  const core = new THREE.Mesh(new THREE.CircleGeometry(0.11, 16), eye);
  core.position.set(0.02, 1.22, 0.475);
  group.add(core);

  const head = new THREE.Mesh(new RoundedBoxGeometry(0.62, 0.52, 0.58, 3, 0.08), shell);
  head.position.y = 1.93;
  group.add(head);
  const visor = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.12, 0.04), eye);
  visor.position.set(0, 1.95, 0.3);
  group.add(visor);
  const brow = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.07, 0.06), armor);
  brow.position.set(0, 2.04, 0.31);
  group.add(brow);

  const shoulderGeo = new RoundedBoxGeometry(0.28, 0.38, 0.5, 2, 0.07);
  const arms: THREE.Mesh[] = [];
  for (const z of [-0.68, 0.68]) {
    const shoulder = new THREE.Mesh(shoulderGeo, armor);
    shoulder.position.set(0, 1.56, z);
    group.add(shoulder);
    const arm = new THREE.Mesh(new RoundedBoxGeometry(0.22, 0.72, 0.24, 2, 0.05), shell);
    arm.position.set(0, 1.13, z);
    group.add(arm);
    arms.push(arm);
  }

  const legs: THREE.Mesh[] = [];
  for (const z of [-0.24, 0.24]) {
    const hip = new THREE.Mesh(new THREE.SphereGeometry(0.13, 8, 8), dark);
    hip.position.set(0, 0.62, z);
    group.add(hip);
    const leg = new THREE.Mesh(new RoundedBoxGeometry(0.28, 0.58, 0.3, 2, 0.05), dark);
    leg.position.set(0, 0.32, z);
    group.add(leg);
    legs.push(leg);
  }

  // Fuzil curto: leitura de "chanceler em campo", sem virar arma gigante.
  const rifle = new THREE.Group();
  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.05, 0.9, 8), dark);
  barrel.rotation.z = Math.PI / 2;
  barrel.position.x = 0.38;
  rifle.add(barrel);
  const stock = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.16, 0.12), armor);
  stock.position.x = -0.1;
  rifle.add(stock);
  rifle.position.set(0.24, 1.18, 0.68);
  group.add(rifle);

  if (hero) {
    group.scale.setScalar(1.12);
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.95, 1.18, 48),
      new THREE.MeshBasicMaterial({
        color: 0x67e8f9,
        transparent: true,
        opacity: 0.9,
        side: THREE.DoubleSide,
      }),
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.04;
    group.add(ring);

    const antenna = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.7, 6), eye);
    antenna.position.set(0, 2.5, 0);
    group.add(antenna);
    const tip = new THREE.Mesh(new THREE.SphereGeometry(0.085, 10, 10), eye);
    tip.position.set(0, 2.88, 0);
    group.add(tip);

    const backpack = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.62, 0.2), armor);
    backpack.position.set(-0.48, 1.22, 0);
    group.add(backpack);
  }

  group.traverse((node) => {
    if (node instanceof THREE.Mesh) {
      node.castShadow = true;
      node.receiveShadow = true;
    }
  });
  group.userData["legs"] = legs;
  group.userData["arms"] = arms;
  return group;
}

export function City3DView({ hero, units, cityName, onDrive, onExit }: City3DViewProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [error, setError] = useState<string | null>(null);
  const liveRef = useRef({ hero, units, onDrive, onExit });
  liveRef.current = { hero, units, onDrive, onExit };

  useEffect(() => {
    if (typeof window === "undefined" || !("WebGLRenderingContext" in window)) {
      setError("Este navegador não expõe WebGL para o modo 3D.");
      return;
    }
    const canvas = canvasRef.current;
    if (!canvas) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Falha ao iniciar o WebGL.");
      return;
    }
    renderer.setPixelRatio(Math.min(1.8, window.devicePixelRatio || 1));
    renderer.setClearColor(0x000000, 0);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.68;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    const scene = new THREE.Scene();
    scene.background = skyGradientTexture();
    scene.fog = new THREE.Fog(0x1b3040, 110, 280);

    const camera = new THREE.PerspectiveCamera(55, 1, 0.1, 320);
    camera.position.set(-16, 9, 4);

    const sunDir = new THREE.Vector3().setFromSphericalCoords(
      1,
      THREE.MathUtils.degToRad(54),
      THREE.MathUtils.degToRad(32),
    );
    const pmrem = new THREE.PMREMGenerator(renderer);
    const environment = new RoomEnvironment();
    const envMap = pmrem.fromScene(environment, 0.04);
    scene.environment = envMap.texture;
    pmrem.dispose();

    scene.add(new THREE.HemisphereLight(0xbfd6e8, 0x2b2620, 0.82));
    const sun = new THREE.DirectionalLight(0xffd7a3, 2.35);
    sun.position.copy(sunDir).multiplyScalar(110);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.left = -82;
    sun.shadow.camera.right = 82;
    sun.shadow.camera.top = 82;
    sun.shadow.camera.bottom = -82;
    sun.shadow.camera.near = 1;
    sun.shadow.camera.far = 260;
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.03;
    scene.add(sun);
    scene.add(sun.target);
    const fill = new THREE.DirectionalLight(0x6fa8ff, 0.45);
    fill.position.set(-30, 18, -36);
    scene.add(fill);

    const moonCanvas = document.createElement("canvas");
    moonCanvas.width = 128;
    moonCanvas.height = 128;
    const moonCtx = moonCanvas.getContext("2d")!;
    const moonGlow = moonCtx.createRadialGradient(64, 64, 4, 64, 64, 64);
    moonGlow.addColorStop(0, "rgba(238,246,255,1)");
    moonGlow.addColorStop(0.22, "rgba(214,234,255,0.9)");
    moonGlow.addColorStop(0.5, "rgba(150,190,230,0.22)");
    moonGlow.addColorStop(1, "rgba(120,160,210,0)");
    moonCtx.fillStyle = moonGlow;
    moonCtx.fillRect(0, 0, 128, 128);
    const moonTexture = new THREE.CanvasTexture(moonCanvas);
    moonTexture.colorSpace = THREE.SRGBColorSpace;
    const moon = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: moonTexture,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        toneMapped: false,
      }),
    );
    moon.scale.set(26, 26, 1);
    moon.position.set(180, 34, 62);
    scene.add(moon);

    const composer = new EffectComposer(renderer);
    const renderPass = new RenderPass(scene, camera);
    const bloomPass = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.18, 0.4, 1.1);
    const outputPass = new OutputPass();
    composer.addPass(renderPass);
    composer.addPass(bloomPass);
    composer.addPass(outputPass);

    addStars(scene);
    addOutskirts(scene);

    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(FIELD_HALF_X * 2 + 12, FIELD_HALF_Z * 2 + 12),
      new THREE.MeshStandardMaterial({
        map: cityGroundTexture(),
        roughness: 0.94,
        metalness: 0.04,
      }),
    );
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    scene.add(ground);

    addCityBlocks(scene);
    addCityBase(scene, -1, "#38bdf8", "CIDADE ALIADA");
    addCityBase(scene, 1, "#fb7185", "CIDADE INIMIGA");

    const centerRing = new THREE.Mesh(
      new THREE.RingGeometry(3.6, 3.9, 48),
      new THREE.MeshBasicMaterial({
        color: 0xfbbf24,
        transparent: true,
        opacity: 0.55,
        side: THREE.DoubleSide,
      }),
    );
    centerRing.rotation.x = -Math.PI / 2;
    centerRing.position.y = 0.05;
    scene.add(centerRing);

    const robots = new Map<string, THREE.Group>();
    const clock = new THREE.Clock();
    let frame = 0;
    let exited = false;

    const resize = () => {
      const parent = canvas.parentElement;
      const width = parent?.clientWidth ?? canvas.clientWidth;
      const height = parent?.clientHeight ?? canvas.clientHeight;
      if (!width || !height) return;
      renderer.setSize(width, height, false);
      composer.setSize(width, height);
      composer.setPixelRatio(renderer.getPixelRatio());
      bloomPass.enabled = width >= 620;
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
    };
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(resize) : null;
    observer?.observe(canvas.parentElement ?? canvas);
    window.addEventListener("resize", resize);
    resize();

    const exit = () => {
      if (exited) return;
      exited = true;
      liveRef.current.onDrive(0, 0);
      liveRef.current.onExit();
    };

    const tick = () => {
      const dt = Math.min(0.05, clock.getDelta());
      const live = liveRef.current;
      const visible = live.units
        .filter((u) => u.alive)
        .filter((u) => u.hero || Math.hypot(u.x - live.hero.x, u.y - live.hero.y) < 78)
        .slice(0, 36);
      const seen = new Set<string>();

      for (const unit of visible) {
        seen.add(unit.id);
        let group = robots.get(unit.id);
        if (!group) {
          group = makeRobot(unit.side === "blue" ? "#2f9ed6" : "#d45656", Boolean(unit.hero));
          group.position.set(toX(unit.x), 0, toZ(unit.y));
          robots.set(unit.id, group);
          scene.add(group);
        }
        const targetX = toX(unit.x);
        const targetZ = toZ(unit.y);
        const k = 1 - Math.exp(-dt * 14);
        const prevX = group.position.x;
        const prevZ = group.position.z;
        group.position.x += (targetX - prevX) * k;
        group.position.z += (targetZ - prevZ) * k;
        const vx = targetX - prevX;
        const vz = targetZ - prevZ;
        const moving = Math.hypot(vx, vz) > 0.01;
        if (moving) {
          group.rotation.y = -Math.atan2(vz, vx);
        }
        const swing = moving ? Math.sin(performance.now() * 0.012) * 0.5 : 0;
        const legs = group.userData["legs"] as THREE.Mesh[] | undefined;
        const arms = group.userData["arms"] as THREE.Mesh[] | undefined;
        legs?.forEach((leg, index) => {
          leg.rotation.x = swing * (index === 0 ? 1 : -1);
        });
        arms?.forEach((arm, index) => {
          arm.rotation.x = -swing * (index === 0 ? 1 : -1);
        });
      }

      for (const [id, group] of robots) {
        if (seen.has(id)) continue;
        scene.remove(group);
        group.traverse((node) => {
          if (node instanceof THREE.Mesh) {
            node.geometry.dispose();
            const material = node.material;
            if (Array.isArray(material)) material.forEach((m) => m.dispose());
            else material.dispose();
          }
        });
        robots.delete(id);
      }

      const heroGroup = robots.get(live.hero.id);
      const heroX = heroGroup?.position.x ?? toX(live.hero.x);
      const heroZ = heroGroup?.position.z ?? toZ(live.hero.y);
      const camK = 1 - Math.exp(-dt * 4.2);
      camera.position.x += (heroX - 16 - camera.position.x) * camK;
      camera.position.y += (8.2 - camera.position.y) * camK;
      camera.position.z += (heroZ + 1 - camera.position.z) * camK;
      camera.lookAt(heroX + 9, 2.4, heroZ);

      // Sair da cidade devolve o jogador ao mapa inteiro.
      if (live.hero.x < 2 || live.hero.x > WORLD_W - 2) exit();

      composer.render();
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(frame);
      observer?.disconnect();
      window.removeEventListener("resize", resize);
      liveRef.current.onDrive(0, 0);
      robots.forEach((group) => scene.remove(group));
      facadeCache.clear();
      envMap.dispose();
      composer.dispose();
      scene.traverse((node) => {
        if (node instanceof THREE.Mesh) {
          node.geometry.dispose();
          const material = node.material;
          if (Array.isArray(material)) material.forEach((m) => m.dispose());
          else material.dispose();
        }
        if (node instanceof THREE.Sprite) {
          node.material.map?.dispose();
          node.material.dispose();
        }
      });
      renderer.dispose();
    };
  }, []);

  useEffect(() => {
    const keys = new Set<string>();
    const apply = () => {
      let dx = 0;
      let dy = 0;
      if (keys.has("w") || keys.has("arrowup")) dy -= 1;
      if (keys.has("s") || keys.has("arrowdown")) dy += 1;
      if (keys.has("a") || keys.has("arrowleft")) dx -= 1;
      if (keys.has("d") || keys.has("arrowright")) dx += 1;
      liveRef.current.onDrive(dx, dy);
    };
    const down = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        liveRef.current.onExit();
        return;
      }
      const key = event.key.toLowerCase();
      if (!["w", "a", "s", "d", "arrowup", "arrowdown", "arrowleft", "arrowright"].includes(key)) {
        return;
      }
      event.preventDefault();
      keys.add(key);
      apply();
    };
    const up = (event: KeyboardEvent) => {
      const key = event.key.toLowerCase();
      if (!keys.delete(key)) return;
      apply();
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      liveRef.current.onDrive(0, 0);
    };
  }, []);

  return (
    <div
      className="absolute inset-0 z-10 overflow-hidden"
      data-testid="city-3d"
      style={{
        background:
          "linear-gradient(180deg, #07131f 0%, #142b3d 32%, #486472 56%, #c08b63 72%, #1c2420 100%)",
      }}
    >
      <canvas ref={canvasRef} className="block h-full w-full touch-none" />

      <div className="pointer-events-none absolute left-3 top-14 z-20 border-l border-primary/70 bg-background/70 px-2 py-1 backdrop-blur-sm">
        <p className="font-mono text-[8px] uppercase tracking-[0.24em] text-primary">
          Cidade 3D · chanceler
        </p>
        <p className="font-display text-base leading-tight text-foreground">
          {cityName ?? "Cidade atual"}
        </p>
        <p className="font-mono text-[9px] uppercase tracking-wider text-muted-foreground">
          {hero.name} · força {Math.round(hero.hp)}
        </p>
        <p className="mt-0.5 font-mono text-[8px] uppercase tracking-wider text-destructive">
          Inimiga a {Math.max(0, Math.round(((WORLD_W - hero.x) / WORLD_W) * 100))}%
        </p>
      </div>

      <button
        type="button"
        onClick={onExit}
        className="absolute right-3 top-14 z-20 border border-border bg-background/80 px-3 py-1.5 font-mono text-[9px] uppercase tracking-wider text-muted-foreground backdrop-blur-sm transition hover:border-primary hover:text-primary"
      >
        ← Mapa
      </button>

      <div className="absolute bottom-4 left-4 z-20">
        <BattleJoystick onChange={(dx, dy) => liveRef.current.onDrive(dx, dy)} />
      </div>
      <p className="pointer-events-none absolute bottom-5 left-1/2 z-20 -translate-x-1/2 whitespace-nowrap border border-border/60 bg-background/70 px-2 py-1 font-mono text-[8px] uppercase tracking-wider text-muted-foreground backdrop-blur-sm">
        WASD / analógico mover · chegue à cidade inimiga · ESC volta ao mapa
      </p>

      {error && (
        <div className="absolute inset-0 z-30 flex flex-col items-center justify-center gap-3 bg-[#0a1418] p-6 text-center">
          <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-primary">
            Modo 3D indisponível
          </p>
          <p className="max-w-xs text-xs text-muted-foreground">{error}</p>
          <button
            type="button"
            onClick={onExit}
            className="border border-primary px-3 py-1.5 font-mono text-[10px] uppercase tracking-wider text-primary"
          >
            Voltar ao mapa
          </button>
        </div>
      )}
    </div>
  );
}
