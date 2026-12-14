@echo off
setlocal
rem ==============================================================================
rem Setup for Windows PCs with an NVIDIA GPU (RTX A500 and others)
rem
rem Runs setup_windows.bat /cuda to prepare backend\.venv (Python 3.14, no uv) and
rem installs requirements-cuda.txt (CUDA 12.6 torch 2.14.1+cu126 + the same pins as
rem requirements-lock.txt). Then it checks and shows whether the GPU (CUDA) is detected.
rem This file is ASCII only: cmd reads .bat files in the console code page.
rem ==============================================================================

call "%~dp0setup_windows.bat" /cuda /nopause
if errorlevel 1 (
    echo [Setup CUDA] Setup failed. See the messages above.
    pause
    exit /b 1
)

echo.
echo [Setup CUDA] Verifying GPU acceleration...
"%~dp0backend\.venv\Scripts\python.exe" -c "import torch; print('----------------------------------------'); print('PyTorch Version :', torch.__version__); print('CUDA Available  :', torch.cuda.is_available()); print('Device Name     :', torch.cuda.get_device_name(0) if torch.cuda.is_available() else 'CPU (CUDA not detected)'); print('----------------------------------------')"

echo.
echo [Setup CUDA] Setup completed!
echo You can now start the application by running start_windows.bat
pause
