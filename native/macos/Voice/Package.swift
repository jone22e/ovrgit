// swift-tools-version: 6.2
import PackageDescription

// Ajudante de voz do Ovseer: fala um texto em qualquer idioma com a voz de uma gravação de referência
// (OmniVoice, em MLX). É uma cópia do ajudante de dublagem do ScreenRx. Pacote à parte porque puxa o MLX e o
// runtime do modelo (minutos para compilar); os outros ajudantes nativos não dependem dele.
let package = Package(
    name: "Voice",
    platforms: [.macOS(.v14)],
    products: [
        .executable(name: "ovseer-voice", targets: ["ovseer-voice"])
    ],
    dependencies: [
        // O runtime de voz, baixado numa revisão fixa e remendado por scripts/build-voice.mjs (ver patches/).
        .package(path: "Vendor/mlx-audio-swift"),
        // The versions that revision was built and tested with. Newer ones change
        // calls it makes, and it stops compiling.
        .package(url: "https://github.com/ml-explore/mlx-swift.git", exact: "0.31.4"),
        .package(url: "https://github.com/ml-explore/mlx-swift-lm.git", exact: "3.31.4"),
        .package(url: "https://github.com/huggingface/swift-huggingface.git", exact: "0.8.1"),
        .package(url: "https://github.com/huggingface/swift-transformers.git", exact: "1.1.9"),
    ],
    targets: [
        // Pure logic with no model dependencies, so it can be unit tested.
        .target(name: "VoiceCore", swiftSettings: [.swiftLanguageMode(.v5)]),
        .executableTarget(
            name: "ovseer-voice",
            dependencies: [
                "VoiceCore",
                .product(name: "MLXAudioTTS", package: "mlx-audio-swift"),
                .product(name: "MLXAudioCore", package: "mlx-audio-swift"),
                .product(name: "MLX", package: "mlx-swift"),
                .product(name: "HuggingFace", package: "swift-huggingface"),
            ],
            swiftSettings: [.swiftLanguageMode(.v5)]),
        .testTarget(name: "VoiceCoreTests", dependencies: ["VoiceCore"], swiftSettings: [.swiftLanguageMode(.v5)]),
    ]
)
