fn main() {
    tauri_build::build();
    #[cfg(windows)]
    {
        println!("cargo:rerun-if-changed=engine-runtime");
        println!("cargo:rerun-if-changed=../scripts/package-runtime.mjs");
        let result = std::process::Command::new("node")
            .arg("../scripts/package-runtime.mjs")
            .status()
            .expect("Node.js is required to prepare the Windows runtime");
        assert!(
            result.success(),
            "Could not package the PDF and OCR runtime"
        );
    }
}
