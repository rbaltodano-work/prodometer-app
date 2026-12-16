// WEB PORT: changes from the React Native original, each marked "WEB PORT" below.
// The WebGPU types come from TypeScript's own DOM library, so there is no reference to
// @webgpu/types; the canvas context is the browser's GPUCanvasContext; the browser
// presents a frame by itself when the task ends, so there is no context.present(); and
// createPipelines is async: it takes a mesh built off the main thread (mesh.ts) and
// compiles its pipelines with createRenderPipelineAsync, so starting the garden never
// holds up the page.
//
// WEB PORT: through the glass the scene is drawn twice, so the garden keeps the display's
// frame rate at the screen's full resolution: at full resolution only the triangles that
// can come close enough to the glass to be seen sharp (near.ts), and at half resolution
// the whole garden, which feeds the blurred layers. Before, the whole garden was drawn
// once at full resolution with 4× multisampling, and that pass was most of the frame.

import { buildGarden, VERTEX_FLOATS, type GardenMesh, type GardenScene } from './geometry';
import { GLASS_SHADER, LAYER_SCALES, LAYERS, NEAR_SCENE_SHADER, SCENE_SHADER, SHADOW_SIZE } from './shader';
import { TIME_OFFSET_BYTES, UNIFORM_FLOATS, type Viewport } from './uniforms';

/** Premultiplied scene colour for the glass pass, float so layers blur without banding. */
const COLOR_FORMAT: GPUTextureFormat = 'rgba16float';
/** Distance behind the glass, resolved like the colour so edges carry their share. */
const DISTANCE_FORMAT: GPUTextureFormat = 'r16float';
const DEPTH_FORMAT: GPUTextureFormat = 'depth24plus';
const SHADOW_FORMAT: GPUTextureFormat = 'depth32float';
/** Samples per pixel. 4× smooths petal edges; tile GPUs resolve it cheaply. */
const MSAA = 4;

/** The frosted-glass pipelines, built only when the garden is viewed through glass. */
export type GlassPipelines = {
  /** The scene drawn for the glass: linear colour plus distance behind the glass. WEB PORT:
   * at full resolution, only what is near enough to the glass to be seen sharp. */
  scene: GPURenderPipeline;
  /** WEB PORT: the whole scene for the glass at half resolution, for the blurred layers. */
  sceneHalf: GPURenderPipeline;
  /** WEB PORT: the triangles near enough to the glass to be seen sharp (near.ts). */
  nearIndexBuffer: GPUBuffer;
  nearIndexCount: number;
  extract: GPURenderPipeline;
  blur: GPURenderPipeline;
  composite: GPURenderPipeline;
  /** WEB PORT: draws the unchanging parts of the glass, once per size. */
  still: GPURenderPipeline;
  sampler: GPUSampler;
  sceneBindGroup: GPUBindGroup;
};

/** Built once per device: the pipelines, the garden mesh and the uniform buffer. */
export type Pipelines = {
  /** Draws straight onto the canvas; null in glass mode, which draws with glass.scene. */
  scene: GPURenderPipeline | null;
  shadow: GPURenderPipeline;
  /** The shadow map pass, the same every frame, so built once. */
  shadowPass: GPURenderPassDescriptor;
  glass: GlassPipelines | null;
  vertexBuffer: GPUBuffer;
  indexBuffer: GPUBuffer;
  indexCount: number;
  uniformBuffer: GPUBuffer;
  bindGroup: GPUBindGroup;
  shadowBindGroup: GPUBindGroup;
  shadowTexture: GPUTexture;
};

/** WEB PORT: where a blurred layer sits in the layer atlas, in texels: x, y, width, height. */
export type Region = [x: number, y: number, width: number, height: number];

/**
 * WEB PORT: the blurred layers share one atlas, so each stage (extract, blur across, blur
 * down) is one render pass drawing every layer into its own region, rather than a pass per
 * layer per stage. Every pass waits for the one before, and those waits, not the drawing,
 * were most of the layers' cost: twelve passes took about 2 ms longer than three on an M4
 * Pro. Each layer reads only its own region, clamped to its edges, exactly as it read its
 * own texture before, so the result is the same.
 */
export function layerRegions(width: number, height: number): Region[] {
  const size = (layer: number) => [Math.ceil(width / LAYER_SCALES[layer]!), Math.ceil(height / LAYER_SCALES[layer]!)] as const;
  const one = size(1);
  const two = size(2);
  const three = size(3);
  const four = size(4);
  // The half-size layer on the left; the quarter-size one to its right, and the sixth- and
  // eighth-size ones side by side under that.
  return [
    [0, 0, one[0], one[1]],
    [one[0], 0, two[0], two[1]],
    [one[0], two[1], three[0], three[1]],
    [one[0] + three[0], two[1], four[0], four[1]],
  ];
}

/** One stage of the blurred layers: a pass into the atlas, drawing each layer into its region. */
type LayerStage = {
  pass: GPURenderPassDescriptor;
  pipeline: GPURenderPipeline;
  draws: { region: Region; bindGroup: GPUBindGroup }[];
};

/** The glass pass's render targets, built only in glass mode. */
export type GlassTargets = {
  /** The scene pass into msaaColor and msaaDistance, the same every frame. */
  scenePass: GPURenderPassDescriptor;
  /** WEB PORT: the half-resolution scene pass, and the viewport that maps it exactly onto the screen. */
  halfPass: GPURenderPassDescriptor;
  halfViewport: [number, number];
  /** WEB PORT: the layers' three stages, in drawing order: extract, blur across, blur down. */
  layerStages: LayerStage[];
  msaaColor: GPUTextureView;
  msaaDistance: GPUTextureView;
  color: GPUTextureView;
  distance: GPUTextureView;
  /** WEB PORT: the layers' parameters, one per layer per stage. */
  layerParams: GPUBuffer[];
  /** WEB PORT: draws the glass's unchanging parts (glassStatic) into their two textures. */
  stillPass: GPURenderPassDescriptor;
  stillBindGroup: GPUBindGroup;
  /** Whether they still need drawing at this size: the first frame after the targets are made. */
  stillPending: boolean;
  compositeBindGroup: GPUBindGroup;
};

/** Built once per canvas size. */
export type Targets = {
  textures: GPUTexture[];
  /** The canvas-format MSAA colour target; null in glass mode, which never draws into it. */
  msaaColor: GPUTextureView | null;
  depth: GPUTextureView;
  glass: GlassTargets | null;
};

/** Everything drawFrame needs, handed to the UI thread once. */
export type Frame = {
  device: GPUDevice;
  // WEB PORT: the browser's canvas context, in place of react-native-webgpu's RNCanvasContext.
  context: GPUCanvasContext;
  pipelines: Pipelines;
  targets: Targets;
  viewport: Viewport;
  /** Draw the garden through the frosted glass instead of straight onto the canvas. */
  glass: boolean;
  /** The backdrop colour, in the canvas's own (sRGB) values: it bypasses the shader. */
  clearColor: GPUColor;
  /** Scratch for the one uniform written per frame. */
  time: Float32Array;
};

/** WEB PORT: what the full-resolution glass pass draws: the triangles that can come near the glass, and how near (near.ts). */
export type NearGeometry = { indices: Uint32Array; distance: number };

// WEB PORT: async, with an optional prebuilt mesh; the pipelines compile in parallel off
// the main thread. The original built the mesh here and compiled each pipeline in turn.
// `near` limits the full-resolution glass pass; without it that pass draws everything.
export async function createPipelines(
  device: GPUDevice,
  format: GPUTextureFormat,
  gardenScene: GardenScene = 'garden',
  glass: boolean = false,
  prebuilt?: GardenMesh,
  near?: NearGeometry,
): Promise<Pipelines> {
  const mesh = prebuilt ?? buildGarden(gardenScene, glass);
  const vertexBuffer = device.createBuffer({
    size: mesh.vertices.byteLength,
    usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
  });
  device.queue.writeBuffer(vertexBuffer, 0, mesh.vertices);
  const indexBuffer = device.createBuffer({
    size: mesh.indices.byteLength,
    usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST,
  });
  device.queue.writeBuffer(indexBuffer, 0, mesh.indices);

  const float = (location: number, offset: number, size: 1 | 3): GPUVertexAttribute => ({
    shaderLocation: location,
    offset: offset * 4,
    format: size === 3 ? 'float32x3' : 'float32',
  });
  const vertexLayout: GPUVertexBufferLayout = {
    arrayStride: VERTEX_FLOATS * 4,
    attributes: [
      float(0, 0, 3),
      float(1, 3, 3),
      float(2, 6, 1),
      float(3, 7, 1),
      float(4, 8, 1),
      float(5, 9, 1),
      float(6, 10, 1),
      float(7, 11, 1),
      float(8, 12, 1),
      // WEB PORT: the plant's x, for spreading the garden on wide screens.
      float(9, 13, 1),
    ],
  };

  const module = compile(device, SCENE_SHADER, 'garden');
  const uniformBuffer = device.createBuffer({
    size: UNIFORM_FLOATS * 4,
    usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
  });
  const shadowPending = device.createRenderPipelineAsync({
    layout: 'auto',
    vertex: { module, entryPoint: 'shadow', buffers: [vertexLayout] },
    primitive: { topology: 'triangle-list', cullMode: 'none' },
    depthStencil: { format: SHADOW_FORMAT, depthWriteEnabled: true, depthCompare: 'less' },
  });
  const shadowTexture = device.createTexture({
    size: { width: SHADOW_SIZE, height: SHADOW_SIZE },
    format: SHADOW_FORMAT,
    usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
  });
  const shadowView = shadowTexture.createView();
  // Plain nearest sampler for textureGather on the shadow map; never a comparison sampler
  // (the iOS simulator's Metal lacks them, see the README).
  const shadowSampler = device.createSampler();
  // Spelled out rather than 'auto': auto layout types the sampler as filtering, which a
  // depth texture can't be read with. Both scene pipelines share it, and so one bind group.
  const sceneLayout = device.createBindGroupLayout({
    entries: [
      {
        binding: 0,
        visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT,
        buffer: { type: 'uniform' },
      },
      { binding: 1, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'depth' } },
      { binding: 2, visibility: GPUShaderStage.FRAGMENT, sampler: { type: 'non-filtering' } },
    ],
  });
  const scenePipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [sceneLayout] });
  const bindGroup = device.createBindGroup({
    layout: sceneLayout,
    entries: [
      { binding: 0, resource: { buffer: uniformBuffer } },
      { binding: 1, resource: shadowView },
      { binding: 2, resource: shadowSampler },
    ],
  });
  // Glass mode never draws straight to the canvas, so it skips compiling this pipeline.
  const scenePending = glass
    ? Promise.resolve(null)
    : device.createRenderPipelineAsync({
        layout: scenePipelineLayout,
        vertex: { module, entryPoint: 'vs', buffers: [vertexLayout] },
        fragment: { module, entryPoint: 'fs', targets: [{ format }] },
        primitive: { topology: 'triangle-list', cullMode: 'none' },
        depthStencil: { format: DEPTH_FORMAT, depthWriteEnabled: true, depthCompare: 'less' },
        multisample: { count: MSAA },
      });

  let glassPending: Promise<GlassPipelines | null> = Promise.resolve(null);
  if (glass) {
    const nearIndices = near?.indices ?? mesh.indices;
    const nearIndexBuffer = device.createBuffer({
      size: Math.max(nearIndices.byteLength, 4),
      usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST,
    });
    if (nearIndices.byteLength > 0) device.queue.writeBuffer(nearIndexBuffer, 0, nearIndices);
    // With clip distances the full-resolution pass cuts its triangles at the near distance
    // (NEAR_SCENE_SHADER); the device has them only if web.ts asked for them.
    const clips = !!near && device.features.has('clip-distances');
    const nearModule = clips ? compile(device, NEAR_SCENE_SHADER, 'garden near') : module;
    const glassScenePipeline = (constants: Record<string, number>, samples: number, cut = false) =>
      device.createRenderPipelineAsync({
        layout: scenePipelineLayout,
        vertex: cut
          ? { module: nearModule, entryPoint: 'vsNear', buffers: [vertexLayout], constants }
          : { module, entryPoint: 'vs', buffers: [vertexLayout] },
        fragment: {
          module: cut ? nearModule : module,
          entryPoint: 'fsGlass',
          targets: [{ format: COLOR_FORMAT }, { format: DISTANCE_FORMAT }],
          constants,
        },
        primitive: { topology: 'triangle-list', cullMode: 'none' },
        depthStencil: { format: DEPTH_FORMAT, depthWriteEnabled: true, depthCompare: 'less' },
        multisample: { count: samples },
      });
    const glassScene = glassScenePipeline(near ? { NEAR_DISTANCE: near.distance } : {}, MSAA, clips);
    // Not multisampled: it only feeds the blurred layers, which average 1 to 16 of its
    // texels each and then blur them by several more, so edges come out just as smooth.
    // Multisampling the garden's many small triangles was most of this pass's cost.
    const glassSceneHalf = glassScenePipeline({ PIXEL_SCALE: 2 }, 1);
    const glassModule = compile(device, GLASS_SHADER, 'garden glass');
    const fullscreen = (entryPoint: string, target: GPUTextureFormat) =>
      device.createRenderPipelineAsync({
        layout: 'auto',
        vertex: { module: glassModule, entryPoint: 'vs' },
        fragment: { module: glassModule, entryPoint, targets: [{ format: target }] },
        primitive: { topology: 'triangle-list' },
      });
    const sampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear' });
    glassPending = Promise.all([
      glassScene,
      glassSceneHalf,
      fullscreen('extract', COLOR_FORMAT),
      fullscreen('blur', COLOR_FORMAT),
      fullscreen('composite', format),
      device.createRenderPipelineAsync({
        layout: 'auto',
        vertex: { module: glassModule, entryPoint: 'vs' },
        fragment: { module: glassModule, entryPoint: 'glassStatic', targets: [{ format: COLOR_FORMAT }, { format: COLOR_FORMAT }] },
        primitive: { topology: 'triangle-list' },
      }),
    ]).then(([scene, sceneHalf, extract, blur, composite, still]) => ({
      scene,
      sceneHalf,
      nearIndexBuffer,
      nearIndexCount: nearIndices.length,
      extract,
      blur,
      composite,
      still,
      sampler,
      sceneBindGroup: bindGroup,
    }));
  }
  const [shadow, scene, glassPipelines] = await Promise.all([shadowPending, scenePending, glassPending]);

  return {
    scene,
    shadow,
    shadowPass: {
      colorAttachments: [],
      depthStencilAttachment: {
        view: shadowView,
        depthClearValue: 1,
        depthLoadOp: 'clear',
        depthStoreOp: 'store',
      },
    },
    glass: glassPipelines,
    vertexBuffer,
    indexBuffer,
    indexCount: mesh.indices.length,
    uniformBuffer,
    bindGroup,
    shadowBindGroup: device.createBindGroup({
      layout: shadow.getBindGroupLayout(0),
      entries: [{ binding: 0, resource: { buffer: uniformBuffer } }],
    }),
    shadowTexture,
  };
}

export function createTargets(
  device: GPUDevice,
  pipelines: Pipelines,
  width: number,
  height: number,
): Targets {
  const textures: GPUTexture[] = [];
  const msaaTexture = (format: GPUTextureFormat) => {
    const t = device.createTexture({
      size: { width, height },
      format,
      sampleCount: MSAA,
      usage: GPUTextureUsage.RENDER_ATTACHMENT,
    });
    textures.push(t);
    return t.createView();
  };
  const glassPipelines = pipelines.glass;
  const targets: Targets = {
    textures,
    // Glass mode draws into its own float targets: a canvas-format MSAA target there was a
    // full-screen 4× buffer (~50 MB on a modern phone) that nothing ever used.
    msaaColor: glassPipelines ? null : msaaTexture(navigator.gpu.getPreferredCanvasFormat()),
    depth: msaaTexture(DEPTH_FORMAT),
    glass: null,
  };
  if (!glassPipelines) return targets;

  const texture = (format: GPUTextureFormat, scale = 1, sampleCount = 1) => {
    // (scale 2 is the half-resolution scene, rounded up like the layers.)
    const t = device.createTexture({
      size: { width: Math.ceil(width / scale), height: Math.ceil(height / scale) },
      format,
      sampleCount,
      usage:
        sampleCount > 1
          ? GPUTextureUsage.RENDER_ATTACHMENT
          : GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
    });
    textures.push(t);
    return t.createView();
  };
  const uniforms = { binding: 0, resource: { buffer: pipelines.uniformBuffer } };
  const color = texture(COLOR_FORMAT);
  const distance = texture(DISTANCE_FORMAT);
  // WEB PORT: the half-resolution scene, which the blurred layers are drawn from.
  const halfColor = texture(COLOR_FORMAT, 2);
  const halfDistance = texture(DISTANCE_FORMAT, 2);

  // Layer 0 sits at the glass and stays sharp; it is read straight from the scene. The
  // others are extracted into atlas A, blurred across into B, then down into A.
  if (LAYER_SCALES.length !== LAYERS) throw new Error('[WindowBloom] LAYER_SCALES must list every layer');
  const regions = layerRegions(width, height);
  const atlasWidth = Math.max(...regions.map(([x, , w]) => x + w));
  const atlasHeight = Math.max(...regions.map(([, y, , h]) => y + h));
  const atlas = () => {
    const t = device.createTexture({
      size: { width: atlasWidth, height: atlasHeight },
      format: COLOR_FORMAT,
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
    });
    textures.push(t);
    return t.createView();
  };
  const atlasA = atlas();
  const atlasB = atlas();
  const layerParams: GPUBuffer[] = [];
  /** A layer's parameters for one stage: which layer, its scale, the blur direction, its region. */
  const params = (index: number, direction: [number, number]) => {
    const buffer = device.createBuffer({ size: 32, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(buffer, 0, new Float32Array([index, LAYER_SCALES[index]!, ...direction, ...regions[index - 1]!]));
    layerParams.push(buffer);
    return { binding: 3, resource: { buffer } };
  };
  const stage = (
    target: GPUTextureView,
    pipeline: GPURenderPipeline,
    entries: (index: number) => GPUBindGroupEntry[],
  ): LayerStage => ({
    pass: { colorAttachments: [{ view: target, loadOp: 'clear', storeOp: 'store' }] },
    pipeline,
    draws: regions.map((region, i) => ({
      region,
      bindGroup: device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: entries(i + 1) }),
    })),
  });
  const blurFrom = (source: GPUTextureView, direction: [number, number]) => (index: number) => [
    uniforms,
    params(index, direction),
    { binding: 4, resource: source },
    { binding: 5, resource: glassPipelines.sampler },
  ];
  const layerStages = [
    stage(atlasA, glassPipelines.extract, (index) => [
      uniforms,
      { binding: 1, resource: halfColor },
      { binding: 2, resource: halfDistance },
      params(index, [0, 0]),
    ]),
    stage(atlasB, glassPipelines.blur, blurFrom(atlasA, [1, 0])),
    stage(atlasA, glassPipelines.blur, blurFrom(atlasB, [0, 1])),
  ];
  // Where the composite finds each layer: its region, then the atlas's size.
  const atlasMap = device.createBuffer({ size: 80, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  device.queue.writeBuffer(atlasMap, 0, new Float32Array([...regions.flat(), atlasWidth, atlasHeight, 0, 0]));
  layerParams.push(atlasMap);

  // WEB PORT: the glass's unchanging parts, drawn on the first frame at this size.
  const glassA = texture(COLOR_FORMAT);
  const glassB = texture(COLOR_FORMAT);
  const msaaColor = texture(COLOR_FORMAT, 1, MSAA);
  const msaaDistance = texture(DISTANCE_FORMAT, 1, MSAA);
  const halfDepth = texture(DEPTH_FORMAT, 2);
  targets.glass = {
    scenePass: {
      colorAttachments: [
        { view: msaaColor, resolveTarget: color, loadOp: 'clear', storeOp: 'discard' },
        { view: msaaDistance, resolveTarget: distance, loadOp: 'clear', storeOp: 'discard' },
      ],
      depthStencilAttachment: {
        view: targets.depth,
        depthClearValue: 1,
        depthLoadOp: 'clear',
        depthStoreOp: 'discard',
      },
    },
    halfPass: {
      colorAttachments: [
        { view: halfColor, loadOp: 'clear', storeOp: 'store' },
        { view: halfDistance, loadOp: 'clear', storeOp: 'store' },
      ],
      depthStencilAttachment: {
        view: halfDepth,
        depthClearValue: 1,
        depthLoadOp: 'clear',
        depthStoreOp: 'discard',
      },
    },
    // Half the screen exactly, so the garden lines up with the full-resolution pass even
    // when the screen's size is odd and the target is rounded up.
    halfViewport: [width / 2, height / 2],
    layerStages,
    msaaColor,
    msaaDistance,
    color,
    distance,
    layerParams,
    stillPass: {
      colorAttachments: [
        { view: glassA, loadOp: 'clear', storeOp: 'store' },
        { view: glassB, loadOp: 'clear', storeOp: 'store' },
      ],
    },
    stillBindGroup: device.createBindGroup({ layout: glassPipelines.still.getBindGroupLayout(0), entries: [uniforms] }),
    stillPending: true,
    compositeBindGroup: device.createBindGroup({
      layout: glassPipelines.composite.getBindGroupLayout(0),
      entries: [
        uniforms,
        { binding: 1, resource: color },
        { binding: 2, resource: distance },
        { binding: 5, resource: glassPipelines.sampler },
        { binding: 6, resource: atlasA },
        { binding: 7, resource: { buffer: atlasMap } },
        { binding: 8, resource: glassA },
        { binding: 9, resource: glassB },
      ],
    }),
  };
  return targets;
}

export function destroyTargets(targets: Targets) {
  for (const texture of targets.textures) texture.destroy();
  if (targets.glass) {
    for (const buffer of targets.glass.layerParams) buffer.destroy();
  }
}

export function destroyPipelines(pipelines: Pipelines) {
  pipelines.glass?.nearIndexBuffer.destroy();
  pipelines.vertexBuffer.destroy();
  pipelines.indexBuffer.destroy();
  pipelines.uniformBuffer.destroy();
  pipelines.shadowTexture.destroy();
}

/** Uploads packed uniforms on the UI thread, leaving `time` to drawFrame. */
export function writeUniforms(frame: Frame, values: readonly number[]) {
  'worklet';
  const data = new Float32Array(values);
  const timeIndex = TIME_OFFSET_BYTES / 4;
  const { queue } = frame.device;
  const buffer = frame.pipelines.uniformBuffer;
  queue.writeBuffer(buffer, 0, data, 0, timeIndex);
  queue.writeBuffer(
    buffer,
    TIME_OFFSET_BYTES + 4,
    data,
    timeIndex + 1,
    data.length - timeIndex - 1,
  );
}

/**
 * WEB PORT: which of the glass's work a frame does. 'all' is everything. On a GPU too slow
 * for that at the display's rate, web.ts alternates 'scene' (the shadow map and the
 * half-resolution scene) and 'layers' (blurring that scene into the layers); both still
 * draw the sharp layer at the glass and the glass itself, so what is sharp moves every
 * frame and only the soft background behind the frost updates every other frame.
 */
export type FramePart = 'all' | 'scene' | 'layers';

/** Renders one frame at `seconds` into the canvas. Runs on the UI thread. */
export function drawFrame(frame: Frame, seconds: number, part: FramePart = 'all') {
  'worklet';
  const { device, context, pipelines, targets } = frame;
  frame.time[0] = seconds;
  device.queue.writeBuffer(pipelines.uniformBuffer, TIME_OFFSET_BYTES, frame.time);

  const glassPipelines = pipelines.glass;
  const glassTargets = targets.glass;
  const glass = frame.glass && glassPipelines && glassTargets;
  // New targets hold nothing yet, so their first frame does everything.
  const all = !glass || part === 'all' || glassTargets.stillPending;
  const scene = all || part === 'scene';
  const layers = all || part === 'layers';

  // Pass descriptors are built once with their targets; only the canvas view is per frame.
  const encoder = device.createCommandEncoder();
  if (scene) {
    const shadowPass = encoder.beginRenderPass(pipelines.shadowPass);
    shadowPass.setPipeline(pipelines.shadow);
    shadowPass.setBindGroup(0, pipelines.shadowBindGroup);
    shadowPass.setVertexBuffer(0, pipelines.vertexBuffer);
    shadowPass.setIndexBuffer(pipelines.indexBuffer, 'uint32');
    shadowPass.drawIndexed(pipelines.indexCount);
    shadowPass.end();
  }

  if (glass) {
    // WEB PORT: the glass's unchanging parts, once per size. The uniforms they read are
    // written with the targets (web.ts), before this frame is submitted.
    if (glassTargets.stillPending) {
      glassTargets.stillPending = false;
      const still = encoder.beginRenderPass(glassTargets.stillPass);
      still.setPipeline(glassPipelines.still);
      still.setBindGroup(0, glassTargets.stillBindGroup);
      still.draw(3);
      still.end();
    }
  }
  if (glass && scene) {
    // WEB PORT: half resolution, everything, for the blurred layers.
    const halfPass = encoder.beginRenderPass(glassTargets.halfPass);
    halfPass.setViewport(0, 0, glassTargets.halfViewport[0], glassTargets.halfViewport[1], 0, 1);
    halfPass.setPipeline(glassPipelines.sceneHalf);
    halfPass.setBindGroup(0, glassPipelines.sceneBindGroup);
    halfPass.setVertexBuffer(0, pipelines.vertexBuffer);
    halfPass.setIndexBuffer(pipelines.indexBuffer, 'uint32');
    halfPass.drawIndexed(pipelines.indexCount);
    halfPass.end();
  }
  if (glass && layers) {
    for (const stage of glassTargets.layerStages) {
      const pass = encoder.beginRenderPass(stage.pass);
      pass.setPipeline(stage.pipeline);
      for (const { region, bindGroup } of stage.draws) {
        pass.setViewport(region[0], region[1], region[2], region[3], 0, 1);
        pass.setBindGroup(0, bindGroup);
        pass.draw(3);
      }
      pass.end();
    }
  }
  if (glass) {
    // WEB PORT: full resolution, only what can be near the glass. It needs nothing the
    // layers make, so it comes after them and the GPU can run it alongside their work.
    const scenePass = encoder.beginRenderPass(glassTargets.scenePass);
    scenePass.setPipeline(glassPipelines.scene);
    scenePass.setBindGroup(0, glassPipelines.sceneBindGroup);
    scenePass.setVertexBuffer(0, pipelines.vertexBuffer);
    scenePass.setIndexBuffer(glassPipelines.nearIndexBuffer, 'uint32');
    if (glassPipelines.nearIndexCount > 0) scenePass.drawIndexed(glassPipelines.nearIndexCount);
    scenePass.end();

    const composite = encoder.beginRenderPass({
      colorAttachments: [
        { view: context.getCurrentTexture().createView(), loadOp: 'clear', storeOp: 'store' },
      ],
    });
    composite.setPipeline(glassPipelines.composite);
    composite.setBindGroup(0, glassTargets.compositeBindGroup);
    composite.draw(3);
    composite.end();
  } else if (pipelines.scene && targets.msaaColor) {
    const pass = encoder.beginRenderPass({
      colorAttachments: [
        {
          view: targets.msaaColor,
          resolveTarget: context.getCurrentTexture().createView(),
          clearValue: frame.clearColor,
          loadOp: 'clear',
          storeOp: 'discard',
        },
      ],
      depthStencilAttachment: {
        view: targets.depth,
        depthClearValue: 1,
        depthLoadOp: 'clear',
        depthStoreOp: 'discard',
      },
    });
    pass.setPipeline(pipelines.scene);
    pass.setBindGroup(0, pipelines.bindGroup);
    pass.setVertexBuffer(0, pipelines.vertexBuffer);
    pass.setIndexBuffer(pipelines.indexBuffer, 'uint32');
    pass.drawIndexed(pipelines.indexCount);
    pass.end();
  }

  device.queue.submit([encoder.finish()]);
  // WEB PORT: no context.present(); the browser shows the frame when this task ends.
}

function compile(device: GPUDevice, code: string, label: string) {
  const module = device.createShaderModule({ code, label });
  module.getCompilationInfo().then((info) => {
    const errors = info.messages.filter((m) => m.type === 'error');
    if (errors.length > 0) {
      const lines = errors.map((m) => `${m.lineNum}:${m.linePos} ${m.message}`).join('\n');
      console.error(`[WindowBloom] ${label} shader failed to compile:\n${lines}`);
    }
  });
  return module;
}
