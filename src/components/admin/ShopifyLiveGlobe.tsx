// src/components/admin/ShopifyLiveGlobe.tsx
import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';

export interface LiveVisitorPoint {
  visitor_id: string;
  user_id?: string | null;
  ip: string;
  country: string;
  city?: string;
  lat: number | null;
  lng: number | null;
  last_event: string;
  total_spent?: number;
}

interface Props {
  visitors: LiveVisitorPoint[];
  todaySummary?: {
    gmv: number;
    order_count: number;
    uv_count: number;
  };
  focusCoords?: { lat: number; lng: number } | null;
}

const YIWU_COORDS = { lat: 29.3068, lng: 120.075 };

const COUNTRY_CENTER: Record<string, { lat: number; lng: number }> = {
  US: { lat: 39.8283, lng: -98.5795 },
  GB: { lat: 55.3781, lng: -3.436 },
  AU: { lat: -25.2744, lng: 133.7751 },
  CA: { lat: 56.1304, lng: -106.3468 },
  DE: { lat: 51.1657, lng: 10.4515 },
  FR: { lat: 46.2276, lng: 2.2137 },
  IT: { lat: 41.8719, lng: 12.5674 },
  ES: { lat: 40.4637, lng: -3.7492 },
  NL: { lat: 52.1326, lng: 5.2913 },
  SE: { lat: 60.1282, lng: 18.6435 },
  JP: { lat: 36.2048, lng: 138.2529 },
  KR: { lat: 35.9078, lng: 127.7669 },
  SG: { lat: 1.3521, lng: 103.8198 },
  HK: { lat: 22.3193, lng: 114.1694 },
  TW: { lat: 23.6978, lng: 120.9605 },
  CN: { lat: 35.8617, lng: 104.1954 },
  MY: { lat: 4.2105, lng: 101.9758 },
  TH: { lat: 15.87, lng: 100.9925 },
  AE: { lat: 23.4241, lng: 53.8478 },
  SA: { lat: 23.8859, lng: 45.0792 },
  BR: { lat: -14.235, lng: -51.9253 },
  MX: { lat: 23.6345, lng: -102.5528 },
  NZ: { lat: -40.9006, lng: 174.886 },
};

const COUNTRY_DISPLAY: Record<string, string> = {
  US: '美国 (United States)',
  GB: '英国 (United Kingdom)',
  AU: '澳大利亚 (Australia)',
  CA: '加拿大 (Canada)',
  DE: '德国 (Germany)',
  FR: '法国 (France)',
  IT: '意大利 (Italy)',
  ES: '西班牙 (Spain)',
  NL: '荷兰 (Netherlands)',
  SE: '瑞典 (Sweden)',
  JP: '日本 (Japan)',
  KR: '韩国 (South Korea)',
  SG: '新加坡 (Singapore)',
  HK: '中国香港 (Hong Kong)',
  TW: '中国台湾 (Taiwan)',
  CN: '中国 (China)',
  MY: '马来西亚 (Malaysia)',
  TH: '泰国 (Thailand)',
  AE: '阿联酋 (UAE)',
  SA: '沙特阿拉伯 (Saudi Arabia)',
  BR: '巴西 (Brazil)',
  MX: '墨西哥 (Mexico)',
  NZ: '新西兰 (New Zealand)',
};

function getCountryFlag(countryCode?: string): string {
  const code = (countryCode || '').toUpperCase().trim();
  if (!/^[A-Z]{2}$/.test(code)) return '🌐';
  return String.fromCodePoint(...[...code].map((c) => 0x1f1a5 + c.charCodeAt(0)));
}

function latLngToVector3(lat: number, lng: number, radius: number): THREE.Vector3 {
  const phi = (90 - lat) * (Math.PI / 180);
  const theta = (lng + 180) * (Math.PI / 180);
  const x = -(radius * Math.sin(phi) * Math.cos(theta));
  const z = radius * Math.sin(phi) * Math.sin(theta);
  const y = radius * Math.cos(phi);
  return new THREE.Vector3(x, y, z);
}

// 1:1 还原图 2 纯白通透 + 亮薄荷绿超清 2048×1024 点阵纹理
function createBrightDottedGlobeTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const width = 2048;
  const height = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;

  // 极浅冰薄荷渐变白底（完全还原图 2 亮白通透质感）
  const oceanGrad = ctx.createLinearGradient(0, 0, 0, height);
  oceanGrad.addColorStop(0, '#eefbf7');
  oceanGrad.addColorStop(0.5, '#f8fefc');
  oceanGrad.addColorStop(1, '#eefbf7');
  ctx.fillStyle = oceanGrad;
  ctx.fillRect(0, 0, width, height);

  const continents: [number, number][][] = [
    // 北美洲
    [[-168, 65], [-140, 70], [-95, 72], [-60, 62], [-53, 47], [-67, 44], [-75, 35], [-81, 25], [-90, 21], [-97, 26], [-105, 20], [-115, 30], [-124, 40], [-130, 55], [-152, 60]],
    // 格陵兰岛
    [[-52, 60], [-42, 60], [-20, 70], [-22, 82], [-48, 82], [-60, 75]],
    // 南美洲
    [[-78, 10], [-62, 10], [-50, 0], [-35, -6], [-38, -15], [-42, -23], [-53, -33], [-65, -45], [-68, -55], [-74, -52], [-71, -30], [-71, -18], [-81, -5]],
    // 欧洲
    [[-10, 36], [-9, 43], [-4, 48], [2, 51], [8, 55], [10, 58], [5, 61], [15, 68], [28, 71], [40, 66], [42, 45], [29, 41], [23, 37], [15, 38], [12, 44], [3, 43]],
    // 非洲
    [[-17, 15], [-13, 28], [-5, 35], [10, 37], [25, 32], [33, 31], [43, 12], [51, 12], [41, -2], [40, -15], [35, -25], [28, -33], [18, -34], [14, -22], [12, -6], [9, 4], [2, 6], [-8, 5]],
    // 亚洲主体
    [[28, 41], [42, 43], [52, 38], [60, 25], [68, 24], [73, 18], [77, 8], [80, 13], [88, 22], [93, 16], [102, 2], [104, 10], [109, 12], [108, 21], [114, 22], [121, 25], [122, 31], [120, 39], [126, 40], [130, 43], [135, 35], [141, 41], [142, 52], [160, 55], [175, 65], [140, 72], [105, 76], [70, 72], [55, 68], [40, 66], [42, 45]],
    // 东南亚群岛
    [[96, 5], [105, -6], [115, -8], [118, -2], [110, 1], [100, 2]],
    [[120, 18], [126, 7], [122, 6], [119, 14]],
    // 澳大利亚 & 新西兰
    [[114, -22], [122, -16], [130, -12], [136, -12], [142, -11], [145, -16], [153, -28], [150, -37], [140, -38], [130, -32], [115, -34]],
    [[167, -46], [174, -41], [178, -37], [173, -35], [171, -43]],
  ];

  const maskCanvas = document.createElement('canvas');
  maskCanvas.width = width;
  maskCanvas.height = height;
  const mCtx = maskCanvas.getContext('2d')!;
  mCtx.fillStyle = '#000000';
  mCtx.fillRect(0, 0, width, height);
  mCtx.fillStyle = '#ffffff';

  continents.forEach((poly) => {
    mCtx.beginPath();
    poly.forEach(([lng, lat], idx) => {
      const x = ((lng + 180) / 360) * width;
      const y = ((90 - lat) / 180) * height;
      if (idx === 0) mCtx.moveTo(x, y);
      else mCtx.lineTo(x, y);
    });
    mCtx.closePath();
    mCtx.fill();
  });

  const maskData = mCtx.getImageData(0, 0, width, height).data;

  // 清爽翡翠薄荷绿圆点阵
  const step = 7;
  const dotRadius = 2.2;

  for (let row = 0; row < height / step; row++) {
    const y = Math.floor(row * step + step / 2);
    const xOffset = row % 2 === 0 ? 0 : step / 2;
    for (let col = 0; col < width / step; col++) {
      const x = Math.floor(col * step + xOffset);
      if (x >= width || y >= height) continue;
      const idx = (y * width + x) * 4;
      if (maskData[idx] > 128) {
        ctx.beginPath();
        ctx.arc(x, y, dotRadius, 0, Math.PI * 2);
        ctx.fillStyle = '#36c9a5';
        ctx.fill();
      }
    }
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = Math.min(16, maxAnisotropy || 8);
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

export default function ShopifyLiveGlobe({ visitors, todaySummary, focusCoords }: Props) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const markersGroupRef = useRef<THREE.Group | null>(null);
  const pulseMeshesRef = useRef<{ mesh: THREE.Mesh; baseScale: number; phase: number }[]>([]);
  const [internalFocus, setInternalFocus] = useState<{ lat: number; lng: number } | null>(null);

  const safeSummary = todaySummary || { gmv: 0, order_count: 0, uv_count: 0 };
  const aov = safeSummary.order_count > 0 ? safeSummary.gmv / safeSummary.order_count : 0;

  // 动态统计按国家/地区划分的当前在线会话数
  const countryStats = useMemo(() => {
    const map = new Map<string, number>();
    visitors.forEach((v) => {
      const code = (v.country || 'UNKNOWN').toUpperCase();
      map.set(code, (map.get(code) || 0) + 1);
    });
    const total = visitors.length || 1;
    return Array.from(map.entries())
      .map(([code, count]) => ({
        code,
        label: COUNTRY_DISPLAY[code] || code,
        count,
        pct: Math.round((count / total) * 100),
      }))
      .sort((a, b) => b.count - a.count);
  }, [visitors]);

  // 相机视距锁定为 330（和图 2 地球大小、留白比例完全一致）
  const CAMERA_DIST = 330;

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const width = container.clientWidth || window.innerWidth;
    const height = container.clientHeight || window.innerHeight;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#ffffff');

    const camera = new THREE.PerspectiveCamera(40, width / height, 0.1, 1000);
    // 默认镜头朝向东亚/太平洋区域（与图 2 视角一致）
    const initPos = latLngToVector3(24, 118, CAMERA_DIST);
    camera.position.copy(initPos);
    cameraRef.current = camera;

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height);
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const GLOBE_RADIUS = 88;
    const maxAnisotropy = renderer.capabilities.getMaxAnisotropy();
    const globeTexture = createBrightDottedGlobeTexture(maxAnisotropy);

    // MeshBasicMaterial：全角度雪白通透，无任何背光发黑阴影
    const globeGeo = new THREE.SphereGeometry(GLOBE_RADIUS, 128, 128);
    const globeMat = new THREE.MeshBasicMaterial({ map: globeTexture });
    scene.add(new THREE.Mesh(globeGeo, globeMat));

    // 外圈淡青绿柔和光晕
    const haloGeo = new THREE.SphereGeometry(GLOBE_RADIUS * 1.036, 96, 96);
    const haloMat = new THREE.MeshBasicMaterial({
      color: '#a7f3d0',
      transparent: true,
      opacity: 0.32,
      side: THREE.BackSide,
    });
    scene.add(new THREE.Mesh(haloGeo, haloMat));

    const markersGroup = new THREE.Group();
    scene.add(markersGroup);
    markersGroupRef.current = markersGroup;

    // 锁定视距（禁止缩放与平移），保留 360° 自由拖动旋转
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableZoom = false;
    controls.enablePan = false;
    controls.enableRotate = true;
    controls.enableDamping = true;
    controls.dampingFactor = 0.06;
    controls.rotateSpeed = 0.65;
    controls.autoRotate = true;
    controls.autoRotateSpeed = 0.45;
    controlsRef.current = controls;

    let resumeTimer: any = null;
    const onStart = () => {
      controls.autoRotate = false;
      clearTimeout(resumeTimer);
    };
    const onEnd = () => {
      resumeTimer = setTimeout(() => {
        controls.autoRotate = true;
      }, 4000);
    };
    controls.addEventListener('start', onStart);
    controls.addEventListener('end', onEnd);

    const handleResize = () => {
      if (!container) return;
      const w = container.clientWidth || window.innerWidth;
      const h = container.clientHeight || window.innerHeight;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    window.addEventListener('resize', handleResize);

    let animId = 0;
    const clock = new THREE.Clock();
    const animate = () => {
      animId = requestAnimationFrame(animate);
      const t = clock.getElapsedTime();

      pulseMeshesRef.current.forEach((item) => {
        const s = item.baseScale * (1 + 0.42 * Math.sin(t * 3.2 + item.phase));
        item.mesh.scale.set(s, s, s);
        const mat = item.mesh.material as THREE.MeshBasicMaterial;
        mat.opacity = 0.6 - 0.35 * Math.sin(t * 3.2 + item.phase);
      });

      controls.update();
      renderer.render(scene, camera);
    };
    animate();

    return () => {
      cancelAnimationFrame(animId);
      clearTimeout(resumeTimer);
      window.removeEventListener('resize', handleResize);
      controls.removeEventListener('start', onStart);
      controls.removeEventListener('end', onEnd);
      controls.dispose();
      globeTexture.dispose();
      globeGeo.dispose();
      globeMat.dispose();
      renderer.dispose();
    };
  }, []);

  // 更新地球上的实时访客光点与成交弧线
  useEffect(() => {
    const group = markersGroupRef.current;
    if (!group) return;

    while (group.children.length > 0) {
      group.remove(group.children[0]);
    }
    pulseMeshesRef.current = [];

    const GLOBE_RADIUS = 88.6;
    const yiwuVec = latLngToVector3(YIWU_COORDS.lat, YIWU_COORDS.lng, GLOBE_RADIUS);

    // 义乌总部紫蓝标记点（与图 2 一致）
    const hubGeo = new THREE.SphereGeometry(1.7, 16, 16);
    const hubMat = new THREE.MeshBasicMaterial({ color: '#4f46e5' });
    const hubMesh = new THREE.Mesh(hubGeo, hubMat);
    hubMesh.position.copy(yiwuVec);
    group.add(hubMesh);

    visitors.forEach((v, idx) => {
      const fallback = COUNTRY_CENTER[(v.country || '').toUpperCase()];
      const lat = v.lat ?? fallback?.lat;
      const lng = v.lng ?? fallback?.lng;
      if (lat == null || lng == null) return;

      const pos = latLngToVector3(lat, lng, GLOBE_RADIUS);
      const isPaid = v.last_event === 'order_paid';
      const isCheckout = v.last_event === 'begin_checkout' || v.last_event === 'add_to_cart';
      const color = isPaid ? '#10b981' : isCheckout ? '#f59e0b' : '#3b82f6';

      const dotGeo = new THREE.SphereGeometry(isPaid ? 1.8 : 1.45, 16, 16);
      const dotMat = new THREE.MeshBasicMaterial({ color });
      const dotMesh = new THREE.Mesh(dotGeo, dotMat);
      dotMesh.position.copy(pos);
      group.add(dotMesh);

      const ringGeo = new THREE.RingGeometry(1.9, 3.3, 32);
      const ringMat = new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: 0.55,
        side: THREE.DoubleSide,
      });
      const ringMesh = new THREE.Mesh(ringGeo, ringMat);
      ringMesh.position.copy(pos);
      ringMesh.lookAt(pos.clone().multiplyScalar(2));
      group.add(ringMesh);
      pulseMeshesRef.current.push({ mesh: ringMesh, baseScale: 1, phase: idx * 0.9 });

      if (isPaid) {
        const mid = pos.clone().add(yiwuVec).multiplyScalar(0.5);
        const dist = pos.distanceTo(yiwuVec);
        mid.normalize().multiplyScalar(GLOBE_RADIUS + Math.max(16, dist * 0.26));

        const curve = new THREE.QuadraticBezierCurve3(pos, mid, yiwuVec);
        const lineGeo = new THREE.BufferGeometry().setFromPoints(curve.getPoints(48));
        const lineMat = new THREE.LineBasicMaterial({ color: '#10b981', transparent: true, opacity: 0.85 });
        group.add(new THREE.Line(lineGeo, lineMat));
      }
    });
  }, [visitors]);

  // 响应外部或内部点击定位旋转
  const activeTarget = internalFocus || focusCoords;
  useEffect(() => {
    if (!activeTarget || !cameraRef.current || !controlsRef.current) return;
    const targetPos = latLngToVector3(activeTarget.lat, activeTarget.lng, CAMERA_DIST);
    controlsRef.current.autoRotate = false;
    cameraRef.current.position.copy(targetPos);
    controlsRef.current.update();
  }, [activeTarget]);

  return (
    <div style={{ position: 'relative', width: '100%', height: '100%', backgroundColor: '#ffffff', overflow: 'hidden' }}>
      {/* 3D 地球画布 */}
      <div
        ref={containerRef}
        style={{
          position: 'absolute',
          inset: 0,
          cursor: 'grab',
          userSelect: 'none',
        }}
      />

      {/* 左侧 4 张全动态实时监控卡片（1:1 还原图 2 布局，零硬编码） */}
      <aside
        style={{
          position: 'relative',
          zIndex: 10,
          width: '100%',
          maxWidth: 340,
          height: '100%',
          overflowY: 'auto',
          padding: 16,
          display: 'flex',
          flexDirection: 'column',
          gap: 12,
          pointerEvents: 'none',
        }}
      >
        {/* 卡片 1：当前访客 / 总销售额 / 订单数 / 客单价 (AOV) */}
        <div
          style={{
            backgroundColor: 'rgba(255,255,255,0.96)',
            backdropFilter: 'blur(8px)',
            borderRadius: 12,
            padding: 16,
            border: '1px solid #e4e5e7',
            boxShadow: '0 2px 6px rgba(0,0,0,0.04)',
            pointerEvents: 'auto',
          }}
        >
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14, paddingBottom: 12, borderBottom: '1px solid #f1f2f4' }}>
            <div>
              <div style={{ fontSize: 12, color: '#6d7175', display: 'flex', alignItems: 'center', gap: 6 }}>
                <span>当前访客</span>
                <span style={{ width: 7, height: 7, borderRadius: '50%', backgroundColor: '#10b981' }} />
              </div>
              <div style={{ fontSize: 22, fontWeight: 700, marginTop: 4 }}>{visitors.length}</div>
            </div>
            <div>
              <div style={{ fontSize: 12, color: '#6d7175' }}>总销售额</div>
              <div style={{ fontSize: 22, fontWeight: 700, marginTop: 4 }}>${Number(safeSummary.gmv || 0).toFixed(2)}</div>
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14, paddingTop: 12 }}>
            <div>
              <div style={{ fontSize: 12, color: '#6d7175' }}>订单数</div>
              <div style={{ fontSize: 20, fontWeight: 700, marginTop: 4 }}>{Number(safeSummary.order_count || 0)}</div>
            </div>
            <div>
              <div style={{ fontSize: 12, color: '#6d7175' }}>客单价 (AOV)</div>
              <div style={{ fontSize: 20, fontWeight: 700, marginTop: 4 }}>${aov.toFixed(2)}</div>
            </div>
          </div>
        </div>

        {/* 卡片 2：客户行为（最近 5 分钟实时活跃漏斗） */}
        <div
          style={{
            backgroundColor: 'rgba(255,255,255,0.96)',
            backdropFilter: 'blur(8px)',
            borderRadius: 12,
            padding: 16,
            border: '1px solid #e4e5e7',
            boxShadow: '0 2px 6px rgba(0,0,0,0.04)',
            pointerEvents: 'auto',
          }}
        >
          <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 12 }}>客户行为 (最近 5 分钟)</div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8 }}>
            <div style={{ borderRight: '1px solid #f1f2f4', paddingRight: 8 }}>
              <div style={{ fontSize: 11, color: '#6d7175' }}>有效购物车</div>
              <div style={{ fontSize: 20, fontWeight: 700, marginTop: 4 }}>
                {visitors.filter((v) => v.last_event === 'add_to_cart').length}
              </div>
            </div>
            <div style={{ borderRight: '1px solid #f1f2f4', padding: '0 8px' }}>
              <div style={{ fontSize: 11, color: '#6d7175' }}>正在结账</div>
              <div style={{ fontSize: 20, fontWeight: 700, marginTop: 4 }}>
                {visitors.filter((v) => v.last_event === 'begin_checkout').length}
              </div>
            </div>
            <div style={{ paddingLeft: 8 }}>
              <div style={{ fontSize: 11, color: '#6d7175' }}>已购买</div>
              <div style={{ fontSize: 20, fontWeight: 700, color: '#10b981', marginTop: 4 }}>
                {Number(safeSummary.order_count || 0)}
              </div>
            </div>
          </div>
        </div>

        {/* 卡片 3：按国家/地区划分的会话数 */}
        <div
          style={{
            backgroundColor: 'rgba(255,255,255,0.96)',
            backdropFilter: 'blur(8px)',
            borderRadius: 12,
            padding: 16,
            border: '1px solid #e4e5e7',
            boxShadow: '0 2px 6px rgba(0,0,0,0.04)',
            pointerEvents: 'auto',
          }}
        >
          <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 12 }}>按国家/地区划分的会话数</div>
          {countryStats.length === 0 ? (
            <p style={{ fontSize: 12, color: '#8c9196', margin: 0 }}>当前暂无在线会话</p>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              {countryStats.map((item) => (
                <div key={item.code}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12.5, marginBottom: 5 }}>
                    <span style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 500 }}>
                      <span>{getCountryFlag(item.code)}</span>
                      <span>{item.label}</span>
                    </span>
                    <span style={{ fontWeight: 600 }}>{item.count} 人</span>
                  </div>
                  <div style={{ width: '100%', height: 6, backgroundColor: '#f1f2f4', borderRadius: 9999, overflow: 'hidden' }}>
                    <div
                      style={{
                        height: '100%',
                        width: `${Math.max(8, item.pct)}%`,
                        backgroundColor: '#14b8a6',
                        borderRadius: 9999,
                        transition: 'width 0.3s ease',
                      }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* 卡片 4：实时进站动态 (IP / 国家) */}
        <div
          style={{
            backgroundColor: 'rgba(255,255,255,0.96)',
            backdropFilter: 'blur(8px)',
            borderRadius: 12,
            padding: 14,
            border: '1px solid #e4e5e7',
            boxShadow: '0 2px 6px rgba(0,0,0,0.04)',
            pointerEvents: 'auto',
            maxHeight: 280,
            display: 'flex',
            flexDirection: 'column',
          }}
        >
          <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 10, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span>实时进站动态 (IP / 国家)</span>
            <span style={{ fontSize: 11, fontWeight: 400, color: '#6d7175' }}>点击定位</span>
          </div>
          <div style={{ overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 8, fontSize: 11.5 }}>
            {visitors.length === 0 ? (
              <p style={{ color: '#6d7175', padding: '16px 0', textAlign: 'center', margin: 0 }}>等待新访客进站...</p>
            ) : (
              visitors.map((v) => {
                const isPaid = v.last_event === 'order_paid';
                const isCheckout = v.last_event === 'begin_checkout';
                const isCart = v.last_event === 'add_to_cart';
                const tagStyle = isPaid
                  ? { bg: '#e3f1df', color: '#008060', text: `完成付款 · $${Number(v.total_spent || 0).toFixed(0)}` }
                  : isCheckout
                  ? { bg: '#fef3c7', color: '#b45309', text: '进入结账' }
                  : isCart
                  ? { bg: '#e0f2fe', color: '#0369a1', text: '已加购' }
                  : { bg: '#f1f2f4', color: '#5c5f62', text: '浏览中' };

                return (
                  <div
                    key={v.visitor_id}
                    onClick={() => {
                      const fallback = COUNTRY_CENTER[(v.country || '').toUpperCase()];
                      const lat = v.lat ?? fallback?.lat;
                      const lng = v.lng ?? fallback?.lng;
                      if (lat != null && lng != null) setInternalFocus({ lat, lng });
                    }}
                    style={{
                      padding: '9px 10px',
                      borderRadius: 8,
                      backgroundColor: '#fafbfb',
                      border: '1px solid #f1f2f4',
                      cursor: 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8,
                    }}
                  >
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontWeight: 600, color: '#202223', display: 'flex', alignItems: 'center', gap: 5 }}>
                        <span>{getCountryFlag(v.country)}</span>
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {v.city ? `${v.city}, ${v.country}` : COUNTRY_DISPLAY[(v.country || '').toUpperCase()] || v.country}
                        </span>
                      </div>
                      <div style={{ fontSize: 10.5, color: '#6d7175', fontFamily: 'monospace', marginTop: 2 }}>IP: {v.ip}</div>
                    </div>
                    <span
                      style={{
                        padding: '3px 8px',
                        borderRadius: 6,
                        backgroundColor: tagStyle.bg,
                        color: tagStyle.color,
                        fontWeight: 600,
                        fontSize: 11,
                        flexShrink: 0,
                      }}
                    >
                      {tagStyle.text}
                    </span>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </aside>
    </div>
  );
}