// WEB PORT: changes from the React Native original, each marked "WEB PORT" below.
// The WebGPU types come from TypeScript's own DOM library, so there is no reference to
// @webgpu/types; the canvas context is the browser's GPUCanvasContext; the browser
// presents a frame by itself when the task ends, so there is no context.present(); and
// createPipelines is async: it takes a mesh built off the main thread (mesh.ts) and
// compiles its pipelines with createRenderPipelineAsync, so starting the garden never
// holds up the page.

import { buildGarden, VERTEX_FLOATS, type GardenMesh, type GardenScene } from './geometry';
import { GLASS_SHADER, LAYER_SCALES, LAYERS, SCENE_SHADER, SHADOW_SIZE } from './shader';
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
  /** The scene drawn for the glass: linear colour plus distance behind the glass. */
  scene: GPURenderPipeline;
  extract: GPURenderPipeline;
  blur: GPURenderPipeline;
  composite: GPURenderPipeline;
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

/** One blurred depth layer: extracted into `a`, blurred across into `b`, then down into `a`. */
type Layer = {
  aView: GPUTextureView;
  bView: GPUTextureView;
  params: GPUBuffer[];
  extract: GPUBindGroup;
  blurAcross: GPUBindGroup;
  blurDown: GPUBindGroup;
};

/** One fullscreen triangle into a fixed target. */
type FullscreenPass = {
  pass: GPURenderPassDescriptor;
  pipeline: GPURenderPipeline;
  bindGroup: GPUBindGroup;
};

/** The glass pass's render targets, built only in glass mode. */
export type GlassTargets = {
  /** The scene pass into msaaColor and msaaDistance, the same every frame. */
  scenePass: GPURenderPassDescriptor;
  /** Every layer's extract and two blur passes, in drawing order. */
  layerPasses: FullscreenPass[];
  msaaColor: GPUTextureView;
  msaaDistance: GPUTextureView;
  color: GPUTextureView;
  distance: GPUTextureView;
  layers: Layer[];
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

// WEB PORT: async, with an optional prebuilt mesh; the pipelines compile in parallel off
// the main thread. The original built the mesh here and compiled each pipeline in turn.
export async function createPipelines(
  device: GPUDevice,
  format: GPUTextureFormat,
  gardenScene: GardenScene = 'garden',
  glass: boolean = false,
  prebuilt?: GardenMesh,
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
    const glassScene = device.createRenderPipelineAsync({
      layout: scenePipelineLayout,
      vertex: { module, entryPoint: 'vs', buffers: [vertexLayout] },
      fragment: {
        module,
        entryPoint: 'fsGlass',
        targets: [{ format: COLOR_FORMAT }, { format: DISTANCE_FORMAT }],
      },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
      depthStencil: { format: DEPTH_FORMAT, depthWriteEnabled: true, depthCompare: 'less' },
      multisample: { count: MSAA },
    });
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
      fullscreen('extract', COLOR_FORMAT),
      fullscreen('blur', COLOR_FORMAT),
      fullscreen('composite', format),
    ]).then(([scene, extract, blur, composite]) => ({ scene, extract, blur, composite, sampler, sceneBindGroup: bindGroup }));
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

  // Layer 0 sits at the glass and stays sharp; it is read straight from the scene.
  const layers = LAYER_SCALES.slice(1).map((scale, i) => {
    const index = i + 1;
    const params = [
      [0, 0],
      [1, 0],
      [0, 1],
    ].map((direction) => {
      const buffer = device.createBuffer({
        size: 16,
        usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
      });
      device.queue.writeBuffer(buffer, 0, new Float32Array([index, scale, ...direction]));
      return buffer;
    });
    const aView = texture(COLOR_FORMAT, scale);
    const bView = texture(COLOR_FORMAT, scale);
    const blurFrom = (view: GPUTextureView, buffer: GPUBuffer) =>
      device.createBindGroup({
        layout: glassPipelines.blur.getBindGroupLayout(0),
        entries: [
          uniforms,
          { binding: 3, resource: { buffer } },
          { binding: 4, resource: view },
          { binding: 5, resource: glassPipelines.sampler },
        ],
      });
    return {
      aView,
      bView,
      params,
      extract: device.createBindGroup({
        layout: glassPipelines.extract.getBindGroupLayout(0),
        entries: [
          uniforms,
          { binding: 1, resource: color },
          { binding: 2, resource: distance },
          { binding: 3, resource: { buffer: params[0]! } },
        ],
      }),
      blurAcross: blurFrom(aView, params[1]!),
      blurDown: blurFrom(bView, params[2]!),
    };
  });
  if (layers.length !== LAYERS - 1)
    throw new Error('[WindowBloom] LAYER_SCALES must list every layer');

  const msaaColor = texture(COLOR_FORMAT, 1, MSAA);
  const msaaDistance = texture(DISTANCE_FORMAT, 1, MSAA);
  const fullscreen = (
    view: GPUTextureView,
    pipeline: GPURenderPipeline,
    bindGroup: GPUBindGroup,
  ): FullscreenPass => ({
    pass: { colorAttachments: [{ view, loadOp: 'clear', storeOp: 'store' }] },
    pipeline,
    bindGroup,
  });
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
    layerPasses: layers.flatMap((layer) => [
      fullscreen(layer.aView, glassPipelines.extract, layer.extract),
      fullscreen(layer.bView, glassPipelines.blur, layer.blurAcross),
      fullscreen(layer.aView, glassPipelines.blur, layer.blurDown),
    ]),
    msaaColor,
    msaaDistance,
    color,
    distance,
    layers,
    compositeBindGroup: device.createBindGroup({
      layout: glassPipelines.composite.getBindGroupLayout(0),
      entries: [
        uniforms,
        { binding: 1, resource: color },
        { binding: 2, resource: distance },
        { binding: 5, resource: glassPipelines.sampler },
        ...layers.map((layer, i) => ({ binding: 6 + i, resource: layer.aView })),
      ],
    }),
  };
  return targets;
}

export function destroyTargets(targets: Targets) {
  for (const texture of targets.textures) texture.destroy();
  if (targets.glass) {
    for (const layer of targets.glass.layers) for (const buffer of layer.params) buffer.destroy();
  }
}

export function destroyPipelines(pipelines: Pipelines) {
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

/** Renders one frame at `seconds` into the canvas. Runs on the UI thread. */
export function drawFrame(frame: Frame, seconds: number) {
  'worklet';
  const { device, context, pipelines, targets } = frame;
  frame.time[0] = seconds;
  device.queue.writeBuffer(pipelines.uniformBuffer, TIME_OFFSET_BYTES, frame.time);

  // Pass descriptors are built once with their targets; only the canvas view is per frame.
  const encoder = device.createCommandEncoder();
  const shadowPass = encoder.beginRenderPass(pipelines.shadowPass);
  shadowPass.setPipeline(pipelines.shadow);
  shadowPass.setBindGroup(0, pipelines.shadowBindGroup);
  shadowPass.setVertexBuffer(0, pipelines.vertexBuffer);
  shadowPass.setIndexBuffer(pipelines.indexBuffer, 'uint32');
  shadowPass.drawIndexed(pipelines.indexCount);
  shadowPass.end();

  const glassPipelines = pipelines.glass;
  const glassTargets = targets.glass;
  if (frame.glass && glassPipelines && glassTargets) {
    const scenePass = encoder.beginRenderPass(glassTargets.scenePass);
    scenePass.setPipeline(glassPipelines.scene);
    scenePass.setBindGroup(0, glassPipelines.sceneBindGroup);
    scenePass.setVertexBuffer(0, pipelines.vertexBuffer);
    scenePass.setIndexBuffer(pipelines.indexBuffer, 'uint32');
    scenePass.drawIndexed(pipelines.indexCount);
    scenePass.end();

    for (const layer of glassTargets.layerPasses) {
      const pass = encoder.beginRenderPass(layer.pass);
      pass.setPipeline(layer.pipeline);
      pass.setBindGroup(0, layer.bindGroup);
      pass.draw(3);
      pass.end();
    }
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
