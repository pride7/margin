//! 触控板手写：读取触控板上每根手指的绝对位置，并在手写模式下冻结系统光标。
//!
//! 触点来自 macOS 私有框架 MultitouchSupport（没有公开 API 能拿到手指的绝对位置）。
//! 框架在运行时用 dlopen 加载：系统更新导致不可用时，只是手写功能报错，应用照常运行。

use serde::Serialize;
use tauri::ipc::Channel;

#[derive(Clone, Serialize)]
pub struct Touch {
    /// 同一根手指从按下到抬起保持不变
    pub id: i32,
    /// 1 刚接触、3 按下、4 按住、5 抬起中、6 残留、7 离开
    pub state: i32,
    /// 归一化坐标，0..1，原点在左下角
    pub x: f32,
    pub y: f32,
    /// 接触强度，按实后约 0.6–0.9
    pub z: f32,
    /// 接触椭圆长轴（mm），手指约 8，手掌明显更大
    pub size: f32,
}

#[derive(Clone, Serialize)]
pub struct TouchFrame {
    pub time: f64,
    pub touches: Vec<Touch>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TrackpadInfo {
    pub devices: usize,
    /// 触控板物理尺寸，用于让书写框保持相同的长宽比
    pub width_mm: f64,
    pub height_mm: f64,
}

/// 开始把触点推送到 channel。重复调用会替换 channel
#[tauri::command]
pub fn trackpad_start(channel: Channel<TouchFrame>) -> Result<TrackpadInfo, String> {
    platform::start(channel)
}

#[tauri::command]
pub fn trackpad_stop() {
    platform::stop();
}

/// 冻结光标前先把它移到窗口中央，保证轻点触控板产生的点击落在本窗口内
#[tauri::command]
pub fn lock_cursor(window: tauri::Window, locked: bool) -> Result<(), String> {
    platform::lock_cursor(&window, locked)
}

/// 解冻光标并停止读取，用于窗口失焦和退出时兜底
pub fn release() {
    let _ = platform::unlock_cursor();
    platform::stop();
}

#[cfg(target_os = "macos")]
mod platform {
    use super::{Touch, TouchFrame, TrackpadInfo};
    use std::ffi::{c_char, c_int, c_void, CStr};
    use std::sync::{Mutex, OnceLock};
    use tauri::ipc::Channel;

    #[repr(C)]
    #[derive(Clone, Copy)]
    struct MtPoint {
        x: f32,
        y: f32,
    }

    #[repr(C)]
    #[derive(Clone, Copy)]
    struct MtVector {
        pos: MtPoint,
        vel: MtPoint,
    }

    /// MultitouchSupport 的触点结构（逆向得到的布局，macOS 27 上实测为 96 字节）。
    /// 只读其中几个字段，其余保留是为了布局正确
    #[repr(C)]
    #[allow(dead_code)]
    struct MtTouch {
        frame: c_int,
        timestamp: f64,
        identifier: c_int,
        state: c_int,
        finger_id: c_int,
        hand_id: c_int,
        normalized: MtVector,
        z_total: f32,
        _field9: c_int,
        angle: f32,
        major_axis: f32,
        minor_axis: f32,
        absolute: MtVector,
        _field14: c_int,
        _field15: c_int,
        z_density: f32,
    }
    const _: () = assert!(std::mem::size_of::<MtTouch>() == 96);

    type DeviceRef = *mut c_void;
    type FrameCallback = extern "C" fn(DeviceRef, *const MtTouch, c_int, f64, c_int) -> c_int;

    type CreateListFn = unsafe extern "C" fn() -> *const c_void;
    type CallbackFn = unsafe extern "C" fn(DeviceRef, FrameCallback);
    type StartFn = unsafe extern "C" fn(DeviceRef, c_int) -> c_int;
    type StopFn = unsafe extern "C" fn(DeviceRef) -> c_int;
    type SurfaceFn = unsafe extern "C" fn(DeviceRef, *mut c_int, *mut c_int) -> c_int;
    type IsBuiltInFn = unsafe extern "C" fn(DeviceRef) -> bool;

    struct Api {
        create_list: CreateListFn,
        register: CallbackFn,
        unregister: CallbackFn,
        start: StartFn,
        stop: StopFn,
        surface_dimensions: SurfaceFn,
        is_built_in: IsBuiltInFn,
    }

    #[repr(C)]
    struct CGPoint {
        x: f64,
        y: f64,
    }

    const RTLD_NOW: c_int = 2;

    unsafe extern "C" {
        fn dlopen(path: *const c_char, mode: c_int) -> *mut c_void;
        fn dlsym(handle: *mut c_void, symbol: *const c_char) -> *mut c_void;
    }

    #[link(name = "CoreFoundation", kind = "framework")]
    unsafe extern "C" {
        fn CFArrayGetCount(array: *const c_void) -> isize;
        fn CFArrayGetValueAtIndex(array: *const c_void, index: isize) -> *const c_void;
    }

    #[link(name = "CoreGraphics", kind = "framework")]
    unsafe extern "C" {
        fn CGAssociateMouseAndMouseCursorPosition(connected: u32) -> i32;
        fn CGWarpMouseCursorPosition(point: CGPoint) -> i32;
    }

    fn api() -> Result<&'static Api, String> {
        static API: OnceLock<Result<Api, String>> = OnceLock::new();
        API.get_or_init(load_api).as_ref().map_err(Clone::clone)
    }

    fn load_api() -> Result<Api, String> {
        const PATH: &CStr =
            c"/System/Library/PrivateFrameworks/MultitouchSupport.framework/MultitouchSupport";
        // SAFETY: 加载系统自带的框架；路径是常量
        let handle = unsafe { dlopen(PATH.as_ptr(), RTLD_NOW) };
        if handle.is_null() {
            return Err("无法加载 MultitouchSupport 框架".into());
        }
        macro_rules! symbol {
            ($name:literal as $ty:ty) => {{
                // SAFETY: handle 有效；符号签名与框架导出的函数一致（社区长期使用的逆向声明）
                let ptr = unsafe { dlsym(handle, $name.as_ptr()) };
                if ptr.is_null() {
                    return Err(format!("MultitouchSupport 缺少 {}", $name.to_string_lossy()));
                }
                unsafe { std::mem::transmute::<*mut c_void, $ty>(ptr) }
            }};
        }
        Ok(Api {
            create_list: symbol!(c"MTDeviceCreateList" as CreateListFn),
            register: symbol!(c"MTRegisterContactFrameCallback" as CallbackFn),
            unregister: symbol!(c"MTUnregisterContactFrameCallback" as CallbackFn),
            start: symbol!(c"MTDeviceStart" as StartFn),
            stop: symbol!(c"MTDeviceStop" as StopFn),
            surface_dimensions: symbol!(c"MTDeviceGetSensorSurfaceDimensions" as SurfaceFn),
            is_built_in: symbol!(c"MTDeviceIsBuiltIn" as IsBuiltInFn),
        })
    }

    /// 设备列表在进程内只取一次并一直持有（插拔妙控板需要重启应用）
    fn devices(api: &Api) -> &'static [usize] {
        static DEVICES: OnceLock<Vec<usize>> = OnceLock::new();
        DEVICES.get_or_init(|| {
            // SAFETY: 返回的 CFArray 不释放，设备引用在进程生命周期内一直有效
            let list = unsafe { (api.create_list)() };
            if list.is_null() {
                return Vec::new();
            }
            let count = unsafe { CFArrayGetCount(list) };
            (0..count)
                .map(|i| unsafe { CFArrayGetValueAtIndex(list, i) } as usize)
                .filter(|&d| d != 0)
                .collect()
        })
    }

    static CHANNEL: Mutex<Option<Channel<TouchFrame>>> = Mutex::new(None);
    static RUNNING: Mutex<bool> = Mutex::new(false);

    /// MultitouchSupport 在自己的线程上调用；有手指时每帧一次，全部抬起后再来一帧空的
    extern "C" fn on_frame(
        _device: DeviceRef,
        touches: *const MtTouch,
        count: c_int,
        time: f64,
        _frame: c_int,
    ) -> c_int {
        let touches = if touches.is_null() || count <= 0 {
            &[][..]
        } else {
            // SAFETY: 框架保证在回调期间 touches 指向 count 个有效元素
            unsafe { std::slice::from_raw_parts(touches, count as usize) }
        };
        let frame = TouchFrame {
            time,
            touches: touches
                .iter()
                .map(|t| Touch {
                    id: t.identifier,
                    state: t.state,
                    x: t.normalized.pos.x,
                    y: t.normalized.pos.y,
                    z: t.z_total,
                    size: t.major_axis,
                })
                .collect(),
        };
        if let Ok(channel) = CHANNEL.lock()
            && let Some(channel) = channel.as_ref()
        {
            let _ = channel.send(frame);
        }
        0
    }

    pub fn start(channel: Channel<TouchFrame>) -> Result<TrackpadInfo, String> {
        let api = api()?;
        let devices = devices(api);
        if devices.is_empty() {
            return Err("没有找到触控板".into());
        }
        *CHANNEL.lock().unwrap_or_else(|e| e.into_inner()) = Some(channel);

        let mut running = RUNNING.lock().unwrap_or_else(|e| e.into_inner());
        if !*running {
            for &device in devices {
                // SAFETY: device 来自 MTDeviceCreateList，回调是 'static 函数
                unsafe {
                    (api.register)(device as DeviceRef, on_frame);
                    (api.start)(device as DeviceRef, 0);
                }
            }
            *running = true;
        }

        // 优先用内置触控板的尺寸（单位 0.01mm）
        let primary = devices
            .iter()
            .copied()
            .find(|&d| unsafe { (api.is_built_in)(d as DeviceRef) })
            .unwrap_or(devices[0]);
        let (mut width, mut height) = (0, 0);
        unsafe { (api.surface_dimensions)(primary as DeviceRef, &mut width, &mut height) };
        Ok(TrackpadInfo {
            devices: devices.len(),
            width_mm: f64::from(width) / 100.0,
            height_mm: f64::from(height) / 100.0,
        })
    }

    pub fn stop() {
        *CHANNEL.lock().unwrap_or_else(|e| e.into_inner()) = None;
        let mut running = RUNNING.lock().unwrap_or_else(|e| e.into_inner());
        if !*running {
            return;
        }
        if let Ok(api) = api() {
            for &device in devices(api) {
                // SAFETY: 与 start 中注册的是同一设备和回调
                unsafe {
                    (api.unregister)(device as DeviceRef, on_frame);
                    (api.stop)(device as DeviceRef);
                }
            }
        }
        *running = false;
    }

    pub fn lock_cursor(window: &tauri::Window, locked: bool) -> Result<(), String> {
        if !locked {
            return unlock_cursor();
        }
        let scale = window.scale_factor().map_err(|e| e.to_string())?;
        let position = window.inner_position().map_err(|e| e.to_string())?;
        let size = window.inner_size().map_err(|e| e.to_string())?;
        let center = CGPoint {
            x: (f64::from(position.x) + f64::from(size.width) / 2.0) / scale,
            y: (f64::from(position.y) + f64::from(size.height) / 2.0) / scale,
        };
        // SAFETY: 纯 CoreGraphics 调用，参数为值类型
        unsafe {
            CGWarpMouseCursorPosition(center);
            CGAssociateMouseAndMouseCursorPosition(0);
        }
        Ok(())
    }

    pub fn unlock_cursor() -> Result<(), String> {
        // SAFETY: 同上
        unsafe { CGAssociateMouseAndMouseCursorPosition(1) };
        Ok(())
    }
}

#[cfg(not(target_os = "macos"))]
mod platform {
    use super::{TouchFrame, TrackpadInfo};
    use tauri::ipc::Channel;

    const UNSUPPORTED: &str = "触控板手写目前只支持 macOS";

    pub fn start(_channel: Channel<TouchFrame>) -> Result<TrackpadInfo, String> {
        Err(UNSUPPORTED.into())
    }
    pub fn stop() {}
    pub fn lock_cursor(_window: &tauri::Window, _locked: bool) -> Result<(), String> {
        Err(UNSUPPORTED.into())
    }
    pub fn unlock_cursor() -> Result<(), String> {
        Ok(())
    }
}
