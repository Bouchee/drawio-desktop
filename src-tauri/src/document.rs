//! Shared on-disk contract for the desktop editor and the stdio host.
use std::{
    fs,
    io::{self, Write},
    os::unix::fs::MetadataExt,
    path::{Path, PathBuf},
    time::SystemTime,
};
#[derive(PartialEq)]
pub(crate) struct Version {
    pub(crate) modified: SystemTime,
    inode: u64,
    length: u64,
    changed: (i64, i64),
}
fn version_of(meta: fs::Metadata) -> io::Result<Version> {
    Ok(Version {
        modified: meta.modified()?,
        inode: meta.ino(),
        length: meta.len(),
        changed: (meta.ctime(), meta.ctime_nsec()),
    })
}

pub(crate) fn stamp(path: &Path) -> io::Result<Option<Version>> {
    match fs::symlink_metadata(path) {
        Ok(meta) if meta.is_file() => version_of(meta).map(Some),
        Ok(_) => Err(io::Error::other("Expected a regular file")),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e),
    }
}

pub(crate) fn snapshot(path: &Path) -> io::Result<(Option<Version>, Option<Vec<u8>>)> {
    let version = stamp(path)?;
    let bytes = if version.is_some() {
        Some(fs::read(path)?)
    } else {
        None
    };
    if stamp(path)? != version {
        return Err(io::Error::other("File changed while reading. Retry."));
    }
    Ok((version, bytes))
}

pub(crate) fn backup_path(path: &Path) -> PathBuf {
    let mut name = std::ffi::OsString::from(".");
    name.push(path.file_name().unwrap());
    name.push(".bkp");
    path.with_file_name(name)
}

// None means create exclusively. Lock the original across comparison and replacement
// so two cooperating processes cannot both commit against the same snapshot.
pub(crate) fn commit(
    path: &Path,
    baseline: Option<&[u8]>,
    bytes: &[u8],
    keep_backup: bool,
) -> io::Result<Version> {
    let _lock = if baseline.is_some() {
        stamp(path)?;
        let file = fs::File::open(path)?;
        file.try_lock()
            .map_err(|_| io::Error::other("Document busy. Read it again."))?;
        Some(file)
    } else {
        None
    };
    let dir = path.parent().ok_or(io::ErrorKind::InvalidInput)?;
    // New drawings stay private (0600). Existing drawings retain their original mode.
    let mut tmp = tempfile::NamedTempFile::new_in(dir)?;
    tmp.write_all(bytes)?;
    // Capture the written inode before commit. A rename can change ctime,
    // in which case changed() rechecks the bytes on its next poll.
    let written = version_of(tmp.as_file().metadata()?)?;
    let (version, contents) = snapshot(path)?;
    if contents.as_deref() != baseline {
        return Err(io::Error::other(
            "File changed on disk. Synchronize or use Save As.",
        ));
    }
    if let Some(contents) = contents {
        tmp.as_file()
            .set_permissions(fs::metadata(path)?.permissions())?;
        tmp.as_file().sync_all()?;
        if keep_backup {
            let backup = backup_path(path);
            stamp(&backup)?;
            let mut previous = tempfile::NamedTempFile::new_in(dir)?;
            previous.write_all(&contents)?;
            previous.as_file().sync_all()?;
            if stamp(path)? != version {
                return Err(io::Error::other("File changed during backup. Use Save As."));
            }
            previous.persist(backup)?;
        }
        if stamp(path)? != version {
            return Err(io::Error::other(
                "File changed before replacement. Use Save As.",
            ));
        }
        tmp.persist(path)?;
    } else {
        tmp.as_file().sync_all()?;
        tmp.persist_noclobber(path)?;
    }

    Ok(written)
}
