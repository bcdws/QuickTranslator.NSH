// ONNX Runtime 的最小封装：直接调 C API（OrtGetApiBase → OrtApi 函数表），不依赖 Microsoft.ML.OnnxRuntime 托管包
// （那个包要 System.Memory 等一串依赖，系统自带 csc 编译不方便）。
// 函数表下标来自 onnxruntime_c_api.h 的 struct OrtApi 成员顺序；这个表只追加不改动，旧下标在新版本里不变。
// onnxruntime.dll 依赖 VC++ 运行库（msvcp140 / vcruntime140），和它放在同一个目录（ocr\），按 DLL 所在目录加载依赖。
using System;
using System.Collections.Generic;
using System.IO;
using System.Runtime.InteropServices;

namespace QuickTranslator.Shot
{
    internal sealed class OrtException : Exception
    {
        public OrtException(string message) : base(message) { }
    }

    /// <summary>一个输出张量：形状 + 数据（float32，ORT 的内存，只在 Run 的回调里有效）</summary>
    internal sealed class OrtTensor
    {
        public long[] Shape;
        public IntPtr Data;
    }

    internal static class Ort
    {
        private const uint ApiVersion = 17; // 用到的函数在 1.17 都已存在；运行库更新也能拿到这个版本的函数表

        [UnmanagedFunctionPointer(CallingConvention.Winapi)] private delegate IntPtr GetApiBaseFn();
        [UnmanagedFunctionPointer(CallingConvention.Winapi)] private delegate IntPtr GetApiFn(uint version);
        [UnmanagedFunctionPointer(CallingConvention.Winapi)] private delegate IntPtr GetVersionStringFn();

        [UnmanagedFunctionPointer(CallingConvention.Winapi)] private delegate IntPtr GetErrorMessageFn(IntPtr status);
        [UnmanagedFunctionPointer(CallingConvention.Winapi)] private delegate IntPtr CreateEnvFn(int level, [MarshalAs(UnmanagedType.LPStr)] string logId, out IntPtr env);
        [UnmanagedFunctionPointer(CallingConvention.Winapi)] private delegate IntPtr CreateSessionFn(IntPtr env, [MarshalAs(UnmanagedType.LPWStr)] string path, IntPtr options, out IntPtr session);
        [UnmanagedFunctionPointer(CallingConvention.Winapi)] private delegate IntPtr RunFn(IntPtr session, IntPtr runOptions, IntPtr[] inputNames, IntPtr[] inputs, UIntPtr inputCount, IntPtr[] outputNames, UIntPtr outputCount, IntPtr[] outputs);
        [UnmanagedFunctionPointer(CallingConvention.Winapi)] private delegate IntPtr CreateSessionOptionsFn(out IntPtr options);
        [UnmanagedFunctionPointer(CallingConvention.Winapi)] private delegate IntPtr SetIntFn(IntPtr options, int value);
        [UnmanagedFunctionPointer(CallingConvention.Winapi)] private delegate IntPtr GetNameFn(IntPtr session, UIntPtr index, IntPtr allocator, out IntPtr name);
        [UnmanagedFunctionPointer(CallingConvention.Winapi)] private delegate IntPtr CreateTensorFn(IntPtr memInfo, IntPtr data, UIntPtr byteLength, long[] shape, UIntPtr shapeLength, int type, out IntPtr value);
        [UnmanagedFunctionPointer(CallingConvention.Winapi)] private delegate IntPtr GetDataFn(IntPtr value, out IntPtr data);
        [UnmanagedFunctionPointer(CallingConvention.Winapi)] private delegate IntPtr GetShapeInfoFn(IntPtr value, out IntPtr info);
        [UnmanagedFunctionPointer(CallingConvention.Winapi)] private delegate IntPtr GetDimCountFn(IntPtr info, out UIntPtr count);
        [UnmanagedFunctionPointer(CallingConvention.Winapi)] private delegate IntPtr GetDimsFn(IntPtr info, [Out] long[] dims, UIntPtr count);
        [UnmanagedFunctionPointer(CallingConvention.Winapi)] private delegate IntPtr CreateCpuMemoryInfoFn(int allocatorType, int memType, out IntPtr info);
        [UnmanagedFunctionPointer(CallingConvention.Winapi)] private delegate IntPtr GetAllocatorFn(out IntPtr allocator);
        [UnmanagedFunctionPointer(CallingConvention.Winapi)] private delegate IntPtr AllocatorFreeFn(IntPtr allocator, IntPtr p);
        [UnmanagedFunctionPointer(CallingConvention.Winapi)] private delegate void ReleaseFn(IntPtr p);
        [UnmanagedFunctionPointer(CallingConvention.Winapi)] private delegate IntPtr StatusFn(IntPtr p);

        private static GetErrorMessageFn _getErrorMessage;
        private static CreateEnvFn _createEnv;
        private static CreateSessionFn _createSession;
        private static RunFn _run;
        private static CreateSessionOptionsFn _createSessionOptions;
        private static SetIntFn _setOptimizationLevel, _setIntraOpThreads, _setInterOpThreads;
        private static GetNameFn _getInputName, _getOutputName;
        private static CreateTensorFn _createTensor;
        private static GetDataFn _getTensorData;
        private static GetShapeInfoFn _getTypeAndShape;
        private static GetDimCountFn _getDimCount;
        private static GetDimsFn _getDims;
        private static CreateCpuMemoryInfoFn _createCpuMemoryInfo;
        private static GetAllocatorFn _getAllocator;
        private static AllocatorFreeFn _allocatorFree;
        private static StatusFn _disableMemPattern;
        private static ReleaseFn _releaseStatus, _releaseMemoryInfo, _releaseSession, _releaseValue, _releaseSessionOptions, _releaseShapeInfo;

        private static IntPtr _env, _memInfo, _allocator;
        private static readonly object InitLock = new object();
        public static string Version;

        [DllImport("kernel32", SetLastError = true, CharSet = CharSet.Unicode)]
        private static extern IntPtr LoadLibraryEx(string path, IntPtr file, uint flags);
        [DllImport("kernel32", CharSet = CharSet.Ansi)]
        private static extern IntPtr GetProcAddress(IntPtr module, string name);
        private const uint LOAD_WITH_ALTERED_SEARCH_PATH = 0x8;

        private static T Fn<T>(IntPtr table, int index) where T : class
        {
            var p = Marshal.ReadIntPtr(table, index * IntPtr.Size);
            if (p == IntPtr.Zero) throw new OrtException("onnxruntime-missing-function-" + index);
            return (T)(object)Marshal.GetDelegateForFunctionPointer(p, typeof(T));
        }

        /// <summary>加载 dir\onnxruntime.dll（一个进程只加载一次）</summary>
        public static void Init(string dir)
        {
            lock (InitLock)
            {
                if (_env != IntPtr.Zero) return;
                var dll = Path.Combine(dir, "onnxruntime.dll");
                if (!File.Exists(dll)) throw new OrtException("ocr-model-missing");
                // ALTERED_SEARCH_PATH：依赖（VC++ 运行库）先在 DLL 自己的目录里找
                var module = LoadLibraryEx(dll, IntPtr.Zero, LOAD_WITH_ALTERED_SEARCH_PATH);
                if (module == IntPtr.Zero) throw new OrtException("onnxruntime-load-failed " + Marshal.GetLastWin32Error());
                var getBase = GetProcAddress(module, "OrtGetApiBase");
                if (getBase == IntPtr.Zero) throw new OrtException("onnxruntime-no-api-base");
                var apiBase = ((GetApiBaseFn)Marshal.GetDelegateForFunctionPointer(getBase, typeof(GetApiBaseFn)))();
                var getApi = (GetApiFn)Marshal.GetDelegateForFunctionPointer(Marshal.ReadIntPtr(apiBase, 0), typeof(GetApiFn));
                var getVersion = (GetVersionStringFn)Marshal.GetDelegateForFunctionPointer(Marshal.ReadIntPtr(apiBase, IntPtr.Size), typeof(GetVersionStringFn));
                Version = Marshal.PtrToStringAnsi(getVersion());
                var api = getApi(ApiVersion);
                if (api == IntPtr.Zero) throw new OrtException("onnxruntime-api-unsupported " + Version);

                _getErrorMessage = Fn<GetErrorMessageFn>(api, 2);
                _createEnv = Fn<CreateEnvFn>(api, 3);
                _createSession = Fn<CreateSessionFn>(api, 7);
                _run = Fn<RunFn>(api, 9);
                _createSessionOptions = Fn<CreateSessionOptionsFn>(api, 10);
                _disableMemPattern = Fn<StatusFn>(api, 17);
                _setOptimizationLevel = Fn<SetIntFn>(api, 23);
                _setIntraOpThreads = Fn<SetIntFn>(api, 24);
                _setInterOpThreads = Fn<SetIntFn>(api, 25);
                _getInputName = Fn<GetNameFn>(api, 36);
                _getOutputName = Fn<GetNameFn>(api, 37);
                _createTensor = Fn<CreateTensorFn>(api, 49);
                _getTensorData = Fn<GetDataFn>(api, 51);
                _getDimCount = Fn<GetDimCountFn>(api, 61);
                _getDims = Fn<GetDimsFn>(api, 62);
                _getTypeAndShape = Fn<GetShapeInfoFn>(api, 65);
                _createCpuMemoryInfo = Fn<CreateCpuMemoryInfoFn>(api, 69);
                _allocatorFree = Fn<AllocatorFreeFn>(api, 76);
                _getAllocator = Fn<GetAllocatorFn>(api, 78);
                _releaseStatus = Fn<ReleaseFn>(api, 93);
                _releaseMemoryInfo = Fn<ReleaseFn>(api, 94);
                _releaseSession = Fn<ReleaseFn>(api, 95);
                _releaseValue = Fn<ReleaseFn>(api, 96);
                _releaseShapeInfo = Fn<ReleaseFn>(api, 99);
                _releaseSessionOptions = Fn<ReleaseFn>(api, 100);

                IntPtr env, mem, alloc;
                Check(_createEnv(3 /* ORT_LOGGING_LEVEL_ERROR */, "shot", out env));
                Check(_createCpuMemoryInfo(0 /* OrtDeviceAllocator */, 0 /* OrtMemTypeDefault */, out mem));
                Check(_getAllocator(out alloc));
                _memInfo = mem;
                _allocator = alloc;
                _env = env;
            }
        }

        internal static void Check(IntPtr status)
        {
            if (status == IntPtr.Zero) return;
            var msg = Marshal.PtrToStringAnsi(_getErrorMessage(status));
            _releaseStatus(status);
            throw new OrtException("onnxruntime: " + msg);
        }

        public sealed class Session : IDisposable
        {
            private IntPtr _handle;
            private readonly IntPtr _inputName, _outputName; // UTF-8 C 字符串（ORT 分配，Dispose 时释放）

            public Session(string modelPath, int threads)
            {
                IntPtr options;
                Check(_createSessionOptions(out options));
                try
                {
                    Check(_setOptimizationLevel(options, 99 /* ORT_ENABLE_ALL */));
                    Check(_setIntraOpThreads(options, threads));
                    Check(_setInterOpThreads(options, 1));
                    Check(_disableMemPattern(options)); // 识别的输入宽度每次不同，内存规划没法复用
                    Check(_createSession(_env, modelPath, options, out _handle));
                }
                finally { _releaseSessionOptions(options); }
                Check(_getInputName(_handle, UIntPtr.Zero, _allocator, out _inputName));
                Check(_getOutputName(_handle, UIntPtr.Zero, _allocator, out _outputName));
            }

            /// <summary>一个输入、一个输出的模型（检测、识别都是）：NCHW float32 进，float32 出。
            /// 输出直接在 ORT 的内存上读（识别的输出有几十 MB，不整块复制）；可以多个线程同时调用</summary>
            public T Run<T>(float[] input, long[] shape, Func<OrtTensor, T> read)
            {
                var pin = GCHandle.Alloc(input, GCHandleType.Pinned);
                IntPtr inValue = IntPtr.Zero;
                var outputs = new IntPtr[1];
                try
                {
                    Check(_createTensor(_memInfo, pin.AddrOfPinnedObject(), (UIntPtr)(input.Length * 4L), shape, (UIntPtr)shape.Length, 1 /* FLOAT */, out inValue));
                    Check(_run(_handle, IntPtr.Zero, new[] { _inputName }, new[] { inValue }, (UIntPtr)1, new[] { _outputName }, (UIntPtr)1, outputs));

                    IntPtr info;
                    Check(_getTypeAndShape(outputs[0], out info));
                    long[] dims;
                    try
                    {
                        UIntPtr count;
                        Check(_getDimCount(info, out count));
                        dims = new long[(int)count];
                        Check(_getDims(info, dims, count));
                    }
                    finally { _releaseShapeInfo(info); }

                    IntPtr data;
                    Check(_getTensorData(outputs[0], out data));
                    return read(new OrtTensor { Shape = dims, Data = data });
                }
                finally
                {
                    if (inValue != IntPtr.Zero) _releaseValue(inValue);
                    if (outputs[0] != IntPtr.Zero) _releaseValue(outputs[0]);
                    pin.Free();
                }
            }

            public void Dispose()
            {
                if (_handle == IntPtr.Zero) return;
                _allocatorFree(_allocator, _inputName);
                _allocatorFree(_allocator, _outputName);
                _releaseSession(_handle);
                _handle = IntPtr.Zero;
            }
        }
    }
}
