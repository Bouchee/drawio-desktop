//! Local connection between sibling executables in the same macOS app.
use std::{
    fs,
    hash::{DefaultHasher, Hash, Hasher},
    io,
    os::{
        fd::AsRawFd,
        unix::{
            ffi::OsStrExt,
            fs::{DirBuilderExt, MetadataExt},
            net::UnixStream,
        },
    },
    path::PathBuf,
    time::Duration,
};

pub const MAX_ARGS: usize = 256 * 1024;
pub const QUERIES: [&str; 7] = [
    "get_active_document",
    "get_current_page",
    "get_selection",
    "insert_cells",
    "update_cells",
    "connect_cells",
    "undo",
];

pub fn address() -> io::Result<PathBuf> {
    let bin = std::env::current_exe()?.canonicalize()?;
    let mut hash = DefaultHasher::new();
    bin.parent().unwrap().hash(&mut hash);
    // SAFETY: geteuid has no preconditions.
    let uid = unsafe { libc::geteuid() };
    let dir = PathBuf::from(format!("/private/tmp/io.github.bouchee.drawio-{uid}"));
    match fs::DirBuilder::new().mode(0o700).create(&dir) {
        Err(e) if e.kind() != io::ErrorKind::AlreadyExists => return Err(e),
        _ => {}
    }
    let meta = fs::symlink_metadata(&dir)?;
    if !meta.is_dir() || meta.uid() != uid || meta.mode() & 0o077 != 0 {
        return Err(io::Error::other("Unsafe editor socket directory"));
    }
    Ok(dir.join(format!("{:x}.sock", hash.finish())))
}

pub fn check(stream: &UnixStream, sibling: &str) -> io::Result<()> {
    let fd = stream.as_raw_fd();
    let mut pid: libc::pid_t = 0;
    let mut len = std::mem::size_of_val(&pid) as libc::socklen_t;
    let mut path = [0u8; libc::PROC_PIDPATHINFO_MAXSIZE as usize];
    let mut uid = 0;
    let mut gid = 0;
    // SAFETY: the socket stays open and both output buffers have the reported sizes.
    let size = unsafe {
        if libc::getpeereid(fd, &mut uid, &mut gid) != 0
            || uid != libc::geteuid()
            || libc::getsockopt(
                fd,
                libc::SOL_LOCAL,
                libc::LOCAL_PEERPID,
                (&mut pid as *mut libc::pid_t).cast(),
                &mut len,
            ) != 0
            || pid <= 0
        {
            return Err(io::Error::other("Unidentified editor peer"));
        }
        libc::proc_pidpath(pid, path.as_mut_ptr().cast(), path.len() as u32)
    };
    let expected = std::env::current_exe()?
        .canonicalize()?
        .with_file_name(sibling);
    if size <= 0 || expected.as_os_str().as_bytes() != &path[..size as usize] {
        return Err(io::Error::other(
            "Expected a sibling executable in the same draw.io Tauri app",
        ));
    }
    stream.set_read_timeout(Some(Duration::from_secs(6)))?;
    stream.set_write_timeout(Some(Duration::from_secs(6)))
}
