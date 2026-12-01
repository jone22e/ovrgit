import AVFoundation
import CoreImage
import CoreImage.CIFilterBuiltins
import RecorderCore
import VideoToolbox

/// Pedido de exportação, montado pelo processo principal (src/main/recording.ts): tamanho, codec e taxas já vêm
/// decididos de lá (src/shared/recording.ts); aqui só se executa.
struct ExportJob: Decodable {
    struct Audio: Decodable {
        let path: String
        /// Onde o arquivo começa, em tempo da gravação (0 para microfone e áudio do sistema; a narração entra no meio).
        let startMs: Double
    }

    let screen: String
    let audio: [Audio]
    let zooms: [ZoomRegion]
    /// Velocidade do arquivo final; o áudio acompanha sem mudar de tom.
    let speed: Double
    let width: Int
    let height: Int
    let fps: Int
    let codec: String
    let videoBitrate: Int
    let audioBitrate: Int
    let output: String
}

struct ExportFailure: Error {
    let message: String
}

/// Exporta uma gravação: recorta e amplia cada quadro conforme a câmera do zoom, aplica a velocidade e codifica
/// em H.264 ou HEVC na taxa pedida, com as trilhas de áudio mixadas. Tudo com AVFoundation, sem FFmpeg.
/// O progresso sai em linhas JSON pelo stdout; SIGTERM cancela e apaga o arquivo incompleto.
enum Exporter {
    private static let lock = NSLock()
    /// O arquivo em produção: o que um cancelamento ou uma falha precisa apagar.
    private static var outputURL: URL?

    static func run(jobPath: String) -> Never {
        signal(SIGPIPE, SIG_IGN)
        let sources = [SIGTERM, SIGINT].map { number -> DispatchSourceSignal in
            signal(number, SIG_IGN)
            let source = DispatchSource.makeSignalSource(signal: number, queue: .global())
            source.setEventHandler { cancel() }
            source.resume()
            return source
        }
        Task {
            do {
                guard let data = FileManager.default.contents(atPath: jobPath) else {
                    throw ExportFailure(message: "Pedido de exportação não encontrado.")
                }
                let job = try JSONDecoder().decode(ExportJob.self, from: data)
                let size = try await export(job)
                emit(["type": "done", "sizeBytes": size])
                exit(0)
            } catch {
                discardOutput()
                let message = (error as? ExportFailure)?.message ?? error.localizedDescription
                emit(["type": "error", "message": message])
                exit(1)
            }
        }
        withExtendedLifetime(sources) { dispatchMain() }
    }

    /// Cancelar é apagar o que foi escrito e sair na hora: o leitor e o escritor morrem com o processo, sem
    /// disputar com as filas que ainda estão passando amostras.
    private static func cancel() {
        discardOutput()
        _exit(130)
    }

    private static func track(output: URL?) {
        lock.lock()
        outputURL = output
        lock.unlock()
    }

    private static func discardOutput() {
        lock.lock()
        let url = outputURL
        lock.unlock()
        guard let url else { return }
        try? FileManager.default.removeItem(at: url)
        removeScratch(of: url)
    }

    /// Ao reordenar o MP4 para começar a tocar logo (`shouldOptimizeForNetworkUse`), o escritor deixa ao lado um
    /// rascunho `<arquivo>.sb-…` do tamanho do vídeo. Ele não faz parte do resultado.
    private static func removeScratch(of url: URL) {
        let folder = url.deletingLastPathComponent()
        let prefix = url.lastPathComponent + ".sb-"
        for name in (try? FileManager.default.contentsOfDirectory(atPath: folder.path)) ?? []
        where name.hasPrefix(prefix) {
            try? FileManager.default.removeItem(at: folder.appendingPathComponent(name))
        }
    }

    private static func emit(_ message: [String: Any]) {
        guard var data = try? JSONSerialization.data(withJSONObject: message) else { return }
        data.append(0x0A)
        try? FileHandle.standardOutput.write(contentsOf: data)
    }

    // MARK: - Exportação

    private static func export(_ job: ExportJob) async throws -> Int64 {
        guard job.speed > 0, job.width >= 2, job.height >= 2, job.fps > 0 else {
            throw ExportFailure(message: "Pedido de exportação inválido.")
        }
        let output = URL(fileURLWithPath: job.output)
        guard !FileManager.default.fileExists(atPath: output.path) else {
            throw ExportFailure(message: "O arquivo de saída já existe.")
        }

        let screen = AVURLAsset(url: URL(fileURLWithPath: job.screen))
        guard let sourceVideo = try await screen.loadTracks(withMediaType: .video).first else {
            throw ExportFailure(message: "A gravação não tem trilha de vídeo.")
        }
        let duration = try await screen.load(.duration)
        guard duration.isNumeric, duration.seconds > 0 else {
            throw ExportFailure(message: "A gravação está vazia.")
        }

        let composition = AVMutableComposition()
        guard
            let video = composition.addMutableTrack(
                withMediaType: .video, preferredTrackID: kCMPersistentTrackID_Invalid)
        else { throw ExportFailure(message: "Não foi possível montar a trilha de vídeo.") }
        try video.insertTimeRange(CMTimeRange(start: .zero, duration: duration), of: sourceVideo, at: .zero)
        try await addAudio(job.audio, to: composition, duration: duration)

        // A velocidade vale para tudo: vídeo e áudio encolhem ou esticam juntos.
        let outputDuration = CMTimeMultiplyByFloat64(duration, multiplier: 1 / job.speed)
        composition.scaleTimeRange(CMTimeRange(start: .zero, duration: duration), toDuration: outputDuration)

        let renderSize = CGSize(width: job.width, height: job.height)
        let zooms = job.zooms.sorted { $0.startMs < $1.startMs }
        let speed = job.speed
        let videoComposition = try await AVMutableVideoComposition.videoComposition(
            with: composition,
            applyingCIFiltersWithHandler: { request in
                // Tempo do arquivo final → instante da gravação, onde os zooms foram marcados.
                let camera = ZoomCamera.cameraAt(zooms, timeMs: request.compositionTime.seconds * speed * 1000)
                request.finish(with: frame(request.sourceImage, camera: camera, size: renderSize), context: nil)
            })
        videoComposition.renderSize = renderSize
        // A tela só entrega quadro novo quando muda; o zoom precisa de quadros no ritmo fixo da saída.
        videoComposition.frameDuration = CMTime(value: 1, timescale: CMTimeScale(job.fps))
        videoComposition.sourceTrackIDForFrameTiming = kCMPersistentTrackID_Invalid
        videoComposition.colorPrimaries = AVVideoColorPrimaries_ITU_R_709_2
        videoComposition.colorTransferFunction = AVVideoTransferFunction_ITU_R_709_2
        videoComposition.colorYCbCrMatrix = AVVideoYCbCrMatrix_ITU_R_709_2

        let reader = try AVAssetReader(asset: composition)
        let videoOutput = AVAssetReaderVideoCompositionOutput(
            videoTracks: [video],
            videoSettings: [
                kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange
            ])
        videoOutput.videoComposition = videoComposition
        videoOutput.alwaysCopiesSampleData = false
        guard reader.canAdd(videoOutput) else { throw ExportFailure(message: "Não foi possível ler a gravação.") }
        reader.add(videoOutput)

        var audioOutput: AVAssetReaderAudioMixOutput?
        let audioTracks = composition.tracks(withMediaType: .audio)
        if !audioTracks.isEmpty {
            let mix = AVAssetReaderAudioMixOutput(
                audioTracks: audioTracks,
                audioSettings: [
                    AVFormatIDKey: kAudioFormatLinearPCM,
                    AVSampleRateKey: CaptureDefaults.audioSampleRate,
                    AVNumberOfChannelsKey: 2,
                    AVLinearPCMBitDepthKey: 16,
                    AVLinearPCMIsFloatKey: false,
                    AVLinearPCMIsBigEndianKey: false,
                    AVLinearPCMIsNonInterleaved: false,
                ])
            // Mantém o tom da voz em qualquer velocidade (0,5× a 3×).
            mix.audioTimePitchAlgorithm = .spectral
            mix.alwaysCopiesSampleData = false
            guard reader.canAdd(mix) else { throw ExportFailure(message: "Não foi possível ler o áudio da gravação.") }
            reader.add(mix)
            audioOutput = mix
        }

        let writer = try AVAssetWriter(outputURL: output, fileType: .mp4)
        writer.shouldOptimizeForNetworkUse = true
        let hevc = job.codec == "hevc"
        let videoInput = AVAssetWriterInput(
            mediaType: .video,
            outputSettings: [
                AVVideoCodecKey: hevc ? AVVideoCodecType.hevc : AVVideoCodecType.h264,
                AVVideoWidthKey: job.width,
                AVVideoHeightKey: job.height,
                AVVideoColorPropertiesKey: [
                    AVVideoColorPrimariesKey: AVVideoColorPrimaries_ITU_R_709_2,
                    AVVideoTransferFunctionKey: AVVideoTransferFunction_ITU_R_709_2,
                    AVVideoYCbCrMatrixKey: AVVideoYCbCrMatrix_ITU_R_709_2,
                ],
                AVVideoCompressionPropertiesKey: [
                    AVVideoAverageBitRateKey: job.videoBitrate,
                    AVVideoExpectedSourceFrameRateKey: job.fps,
                    AVVideoMaxKeyFrameIntervalDurationKey: 2,
                    AVVideoProfileLevelKey: hevc
                        ? kVTProfileLevel_HEVC_Main_AutoLevel as String : AVVideoProfileLevelH264HighAutoLevel,
                ] as [String: Any],
            ])
        videoInput.expectsMediaDataInRealTime = false
        guard writer.canAdd(videoInput) else {
            throw ExportFailure(message: "O codificador recusou o vídeo (\(job.width)x\(job.height), \(job.codec)).")
        }
        writer.add(videoInput)

        var audioInput: AVAssetWriterInput?
        if audioOutput != nil {
            let input = AVAssetWriterInput(
                mediaType: .audio,
                outputSettings: [
                    AVFormatIDKey: kAudioFormatMPEG4AAC,
                    AVSampleRateKey: CaptureDefaults.audioSampleRate,
                    AVNumberOfChannelsKey: 2,
                    AVEncoderBitRateKey: job.audioBitrate,
                ])
            input.expectsMediaDataInRealTime = false
            guard writer.canAdd(input) else { throw ExportFailure(message: "O codificador recusou o áudio.") }
            writer.add(input)
            audioInput = input
        }

        track(output: output)

        guard reader.startReading() else {
            throw ExportFailure(message: reader.error?.localizedDescription ?? "Não foi possível ler a gravação.")
        }
        guard writer.startWriting() else {
            throw ExportFailure(message: writer.error?.localizedDescription ?? "Não foi possível criar o arquivo.")
        }
        writer.startSession(atSourceTime: .zero)

        let total = outputDuration.seconds
        let progress = Progress()
        await withTaskGroup(of: Void.self) { group in
            group.addTask {
                await pump(videoOutput, into: videoInput, label: "video") { time in
                    progress.report(time / total)
                }
            }
            if let audioOutput, let audioInput {
                group.addTask { await pump(audioOutput, into: audioInput, label: "audio") { _ in } }
            }
        }

        if reader.status == .failed {
            writer.cancelWriting()
            throw ExportFailure(message: reader.error?.localizedDescription ?? "A leitura da gravação falhou.")
        }
        await writer.finishWriting()
        guard writer.status == .completed else {
            throw ExportFailure(message: writer.error?.localizedDescription ?? "A gravação do arquivo falhou.")
        }
        // Pronto: um cancelamento que chegue agora não apaga mais o arquivo.
        track(output: nil)
        removeScratch(of: output)
        let attributes = try? FileManager.default.attributesOfItem(atPath: output.path)
        return (attributes?[.size] as? NSNumber)?.int64Value ?? 0
    }

    /// Põe cada arquivo de áudio na composição, no instante em que começou. Arquivos que não se sobrepõem dividem
    /// uma trilha (os trechos de narração); os que tocam juntos (microfone e sistema) ganham uma trilha cada.
    private static func addAudio(
        _ files: [ExportJob.Audio], to composition: AVMutableComposition, duration: CMTime
    ) async throws {
        var tracks: [(track: AVMutableCompositionTrack, end: CMTime)] = []
        for file in files.sorted(by: { $0.startMs < $1.startMs }) {
            let asset = AVURLAsset(url: URL(fileURLWithPath: file.path))
            guard let source = try await asset.loadTracks(withMediaType: .audio).first else { continue }
            let start = CMTime(value: CMTimeValue(max(0, file.startMs).rounded()), timescale: 1000)
            guard start < duration else { continue }
            // O que passar do fim da gravação fica de fora.
            let length = min(try await asset.load(.duration), duration - start)
            guard length.isNumeric, length > .zero else { continue }

            var slot = tracks.firstIndex { $0.end <= start }
            if slot == nil {
                guard
                    let track = composition.addMutableTrack(
                        withMediaType: .audio, preferredTrackID: kCMPersistentTrackID_Invalid)
                else { continue }
                tracks.append((track, .zero))
                slot = tracks.count - 1
            }
            guard let slot else { continue }
            try tracks[slot].track.insertTimeRange(CMTimeRange(start: .zero, duration: length), of: source, at: start)
            tracks[slot].end = start + length
        }
    }

    /// O quadro final: a parte que a câmera mostra, ampliada até o tamanho da saída.
    private static func frame(_ source: CIImage, camera: Camera, size: CGSize) -> CIImage {
        let extent = source.extent
        let visible = ZoomCamera.visibleRect(camera)
        // O Core Image mede de baixo para cima; a câmera, de cima para baixo.
        let crop = CGRect(
            x: extent.minX + visible.x * extent.width,
            y: extent.minY + (1 - visible.y - visible.height) * extent.height,
            width: visible.width * extent.width,
            height: visible.height * extent.height)
        let scaleY = size.height / crop.height
        let filter = CIFilter.lanczosScaleTransform()
        filter.inputImage = source.cropped(to: crop)
            .transformed(by: CGAffineTransform(translationX: -crop.minX, y: -crop.minY))
        filter.scale = Float(scaleY)
        filter.aspectRatio = Float((size.width / crop.width) / scaleY)
        let scaled = filter.outputImage ?? source
        return scaled.cropped(to: CGRect(origin: .zero, size: size))
    }

    /// Passa as amostras de uma saída do leitor para uma entrada do escritor, no ritmo que o escritor aceita.
    private static func pump(
        _ output: AVAssetReaderOutput, into input: AVAssetWriterInput, label: String,
        onTime: @escaping @Sendable (Double) -> Void
    ) async {
        // Leitor e escritor só são usados na fila abaixo, uma amostra por vez.
        let pipe = Pipe(output: output, input: input)
        await withCheckedContinuation { (continuation: CheckedContinuation<Void, Never>) in
            let queue = DispatchQueue(label: "com.c2s.ovseer.record.export.\(label)")
            pipe.input.requestMediaDataWhenReady(on: queue) {
                while pipe.input.isReadyForMoreMediaData {
                    guard let buffer = pipe.output.copyNextSampleBuffer(), pipe.input.append(buffer) else {
                        pipe.input.markAsFinished()
                        continuation.resume()
                        return
                    }
                    onTime(buffer.presentationTimeStamp.seconds)
                }
            }
        }
    }

    private struct Pipe: @unchecked Sendable {
        let output: AVAssetReaderOutput
        let input: AVAssetWriterInput
    }

    /// Avisa o progresso no máximo algumas vezes por segundo.
    private final class Progress: @unchecked Sendable {
        private let lock = NSLock()
        private var lastSent = Date.distantPast

        func report(_ fraction: Double) {
            lock.lock()
            let due = Date().timeIntervalSince(lastSent) >= 0.2
            if due { lastSent = Date() }
            lock.unlock()
            guard due, fraction.isFinite else { return }
            Exporter.emit(["type": "progress", "fraction": min(max(fraction, 0), 1)])
        }
    }
}
