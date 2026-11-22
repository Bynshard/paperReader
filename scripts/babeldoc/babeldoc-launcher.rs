//! Tiny launcher for the bundled BabelDOC runtime.
//!
//! The portable Windows package ships an embedded Python + BabelDOC
//! site-packages.  This executable is the stable `babeldoc` entry point the
//! Rust core spawns; it forwards every argument to `babeldoc.main.cli()` in the
//! bundled interpreter and mirrors its exit code.
#![cfg_attr(windows, windows_subsystem = "windows")]

use std::env;
use std::process::{exit, Command};

fn main() {
    let exe = match env::current_exe() {
        Ok(path) => path,
        Err(err) => {
            eprintln!("无法定位内置 BabelDOC：{err}");
            exit(2);
        }
    };
    let dir = match exe.parent() {
        Some(dir) => dir.to_path_buf(),
        None => {
            eprintln!("无法定位内置 BabelDOC 目录：{}", exe.display());
            exit(2);
        }
    };
    let python = dir
        .join("runtime")
        .join(if cfg!(windows) { "python.exe" } else { "bin/python3" });
    if !python.exists() {
        eprintln!("内置 BabelDOC 运行时缺失：{}", python.display());
        exit(2);
    }
    let script = dir.join("babeldoc_cli.py");
    if !script.exists() {
        eprintln!("内置 BabelDOC 入口缺失：{}", script.display());
        exit(2);
    }
    let mut command = Command::new(&python);
    command
        .arg(&script)
        .args(env::args_os().skip(1))
        .env("PYTHONUTF8", "1")
        .env("PYTHONIOENCODING", "utf-8")
        .env("PYTHONUNBUFFERED", "1")
        .env_remove("PYTHONPATH")
        .env_remove("PYTHONHOME");
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        // Keep Python from opening a console window behind the Electron app.
        command.creation_flags(0x0800_0000);
        if let Err(error) = windows_job::contain_process_tree() {
            eprintln!("无法保护内置 BabelDOC 子进程：{error}");
            exit(2);
        }
    }
    match command.status() {
        Ok(status) => exit(status.code().unwrap_or(1)),
        Err(err) => {
            eprintln!("无法启动内置 BabelDOC：{err}");
            exit(2);
        }
    }
}

#[cfg(windows)]
mod windows_job {
    use std::{ffi::c_void, io, mem, ptr};

    type Handle = *mut c_void;

    #[repr(C)]
    struct BasicLimits {
        process_time: i64,
        job_time: i64,
        flags: u32,
        min_working_set: usize,
        max_working_set: usize,
        active_process_limit: u32,
        affinity: usize,
        priority: u32,
        scheduling_class: u32,
    }

    #[repr(C)]
    struct ExtendedLimits {
        basic: BasicLimits,
        io: [u64; 6],
        process_memory_limit: usize,
        job_memory_limit: usize,
        peak_process_memory: usize,
        peak_job_memory: usize,
    }

    #[link(name = "kernel32")]
    extern "system" {
        fn CreateJobObjectW(attributes: *mut c_void, name: *const u16) -> Handle;
        fn SetInformationJobObject(job: Handle, class: i32, info: *const c_void, size: u32) -> i32;
        fn AssignProcessToJobObject(job: Handle, process: Handle) -> i32;
        fn GetCurrentProcess() -> Handle;
        fn CloseHandle(handle: Handle) -> i32;
    }

    pub fn contain_process_tree() -> io::Result<()> {
        const EXTENDED_LIMIT_INFORMATION: i32 = 9;
        const KILL_ON_JOB_CLOSE: u32 = 0x2000;
        unsafe {
            let job = CreateJobObjectW(ptr::null_mut(), ptr::null());
            if job.is_null() {
                return Err(io::Error::last_os_error());
            }
            let mut limits: ExtendedLimits = mem::zeroed();
            limits.basic.flags = KILL_ON_JOB_CLOSE;
            if SetInformationJobObject(job, EXTENDED_LIMIT_INFORMATION, ptr::addr_of!(limits).cast(), mem::size_of_val(&limits) as u32) == 0
                || AssignProcessToJobObject(job, GetCurrentProcess()) == 0
            {
                let error = io::Error::last_os_error();
                CloseHandle(job);
                return Err(error);
            }
            // Windows closes this non-inheritable handle when the launcher
            // exits, even after TerminateProcess. Python inherits job membership.
            Ok(())
        }
    }
}
