// ==========================================
// LÓGICA PARA ALTERNAR ENTRE LOGIN Y REGISTRO
// ==========================================
const loginContainer = document.getElementById('loginContainer');
const registerContainer = document.getElementById('registerContainer');
const navLogin = document.getElementById('navLogin');
const navRegister = document.getElementById('navRegister');

const mostrarLogin = () => {
    registerContainer.classList.add('hidden');
    loginContainer.classList.remove('hidden');
    navLogin.classList.add('nav-tab--activa');
    navRegister.classList.remove('nav-tab--activa');
};

const mostrarRegistro = () => {
    loginContainer.classList.add('hidden');
    registerContainer.classList.remove('hidden');
    navRegister.classList.add('nav-tab--activa');
    navLogin.classList.remove('nav-tab--activa');
};

document.getElementById('showRegister').addEventListener('click', mostrarRegistro);
document.getElementById('showLogin').addEventListener('click', mostrarLogin);
navLogin.addEventListener('click', mostrarLogin);
navRegister.addEventListener('click', mostrarRegistro);

// ==========================================
// VALIDACIÓN DEL FORMULARIO DE REGISTRO
// ==========================================
const formularioRegistro = document.getElementById('formulario_registro');
const inputs = document.querySelectorAll('#formulario_registro input');

const expresiones = {
    usuario: /^[a-zA-Z0-9_-]{4,16}$/,
    password: /^.{4,12}$/,
    correo: /^[a-zA-Z0-9_.+-]+@[a-zA-Z0-9-]+\.[a-zA-Z0-9-.]+$/
};

const campos = {
    usuario: false,
    correo: false,
    correo2: false,
    password: false,
    password2: false
};

const validarFormulario = (e) => {
    switch (e.target.name) {
        case 'usuario':
            validarCampo(expresiones.usuario, e.target, 'usuario');
            break;
        case 'correo':
            validarCampo(expresiones.correo, e.target, 'correo');
            validarCorreo2();
            break;
        case 'correo2':
            validarCorreo2();
            break;
        case 'password':
            validarCampo(expresiones.password, e.target, 'password');
            validarPassword2();
            break;
        case 'password2':
            validarPassword2();
            break;
    }
};

const validarCampo = (expresion, input, campo) => {
    const grupo = document.getElementById(`grupo__${campo}`);
    const icono = document.querySelector(`#grupo__${campo} i`);
    const mensajeError = document.querySelector(`#grupo__${campo} .formulario__input-error`);

    if (expresion.test(input.value.trim())) {
        grupo.classList.remove('formulario__grupo-incorrecto');
        grupo.classList.add('formulario__grupo-correcto');
        icono.classList.add('fa-check-circle');
        icono.classList.remove('fa-times-circle');
        mensajeError.classList.remove('formulario__input-error-activo');
        campos[campo] = true;
    } else {
        grupo.classList.add('formulario__grupo-incorrecto');
        grupo.classList.remove('formulario__grupo-correcto');
        icono.classList.add('fa-times-circle');
        icono.classList.remove('fa-check-circle');
        mensajeError.classList.add('formulario__input-error-activo');
        campos[campo] = false;
    }
};

const validarPassword2 = () => {
    const inputPassword1 = document.getElementById('password');
    const inputPassword2 = document.getElementById('password2');
    const grupo = document.getElementById('grupo__password2');
    const icono = document.querySelector('#grupo__password2 i');
    const mensajeError = document.querySelector('#grupo__password2 .formulario__input-error');

    if (inputPassword1.value !== inputPassword2.value || inputPassword2.value === '') {
        grupo.classList.add('formulario__grupo-incorrecto');
        grupo.classList.remove('formulario__grupo-correcto');
        icono.classList.add('fa-times-circle');
        icono.classList.remove('fa-check-circle');
        mensajeError.classList.add('formulario__input-error-activo');
        campos.password2 = false;
    } else {
        grupo.classList.remove('formulario__grupo-incorrecto');
        grupo.classList.add('formulario__grupo-correcto');
        icono.classList.remove('fa-times-circle');
        icono.classList.add('fa-check-circle');
        mensajeError.classList.remove('formulario__input-error-activo');
        campos.password2 = true;
    }
};

const validarCorreo2 = () => {
    const inputCorreo1 = document.getElementById('correo');
    const inputCorreo2 = document.getElementById('correo2');
    const grupo = document.getElementById('grupo__correo2');
    const icono = document.querySelector('#grupo__correo2 i');
    const mensajeError = document.querySelector('#grupo__correo2 .formulario__input-error');

    if (inputCorreo1.value !== inputCorreo2.value || inputCorreo2.value === '') {
        grupo.classList.add('formulario__grupo-incorrecto');
        grupo.classList.remove('formulario__grupo-correcto');
        icono.classList.add('fa-times-circle');
        icono.classList.remove('fa-check-circle');
        mensajeError.classList.add('formulario__input-error-activo');
        campos.correo2 = false;
    } else {
        grupo.classList.remove('formulario__grupo-incorrecto');
        grupo.classList.add('formulario__grupo-correcto');
        icono.classList.remove('fa-times-circle');
        icono.classList.add('fa-check-circle');
        mensajeError.classList.remove('formulario__input-error-activo');
        campos.correo2 = true;
    }
};

inputs.forEach((input) => {
    input.addEventListener('keyup', validarFormulario);
    input.addEventListener('blur', validarFormulario);
});

// ==========================================
// CONEXIÓN CON EL SERVIDOR NODE.JS
// ==========================================

// --- Enviar Formulario de Registro ---
formularioRegistro.addEventListener('submit', async (e) => {
    e.preventDefault();
    const terminos = document.getElementById('terminos').checked;
    const mensajeGeneral = document.getElementById('formulario__mensaje');
    const mensajeExito = document.getElementById('formulario__mensaje-exito');

    if (campos.usuario && campos.correo && campos.correo2 && campos.password && campos.password2 && terminos) {
        const datosRegistro = {
            empresa: document.getElementById('usuario').value.trim(),
            correo: document.getElementById('correo').value.trim(),
            password: document.getElementById('password').value
        };

        try {
            const respuesta = await fetch('/api/registro', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(datosRegistro)
            });

            const resultado = await respuesta.json();

            if (respuesta.ok) {
                formularioRegistro.reset();
                mensajeExito.innerText = resultado.message || 'Registro completado exitosamente!';
                mensajeExito.classList.add('formulario__mensaje-exito-activo');
                mensajeGeneral.classList.remove('formulario__mensaje-activo');

                document.querySelectorAll('.formulario__grupo-correcto').forEach((grupo) => {
                    grupo.classList.remove('formulario__grupo-correcto');
                });

                Object.keys(campos).forEach((key) => {
                    campos[key] = false;
                });

                setTimeout(() => {
                    mensajeExito.classList.remove('formulario__mensaje-exito-activo');
                    mostrarLogin();
                }, 2000);
            } else {
                mensajeGeneral.querySelector('p').innerHTML =
                    `<i class="fas fa-exclamation-triangle"></i> <b>Error:</b> ${resultado.error || 'No se pudo completar el registro.'}`;
                mensajeGeneral.classList.add('formulario__mensaje-activo');
            }
        } catch (error) {
            console.error('Error:', error);
            mensajeGeneral.querySelector('p').innerHTML =
                '<i class="fas fa-exclamation-triangle"></i> <b>Error:</b> Ocurrió un error de conexión con el servidor.';
            mensajeGeneral.classList.add('formulario__mensaje-activo');
        }
    } else {
        mensajeGeneral.querySelector('p').innerHTML =
            '<i class="fas fa-exclamation-triangle"></i> <b>Error:</b> Por favor rellena el formulario correctamente.';
        mensajeGeneral.classList.add('formulario__mensaje-activo');
    }
});

// --- Enviar Formulario de Login ---
const formularioLogin = document.getElementById('formulario_login');
const loginErrorBox = document.getElementById('login_error_mensaje');
const loginErrorTexto = document.getElementById('login_error_texto');

const mostrarErrorLogin = (texto = 'El correo o la contraseña no existen') => {
    loginErrorTexto.textContent = texto;
    loginErrorBox.classList.add('formulario__mensaje-activo');
};

formularioLogin.addEventListener('submit', async (e) => {
    e.preventDefault();
    loginErrorBox.classList.remove('formulario__mensaje-activo');

    const inputEmpresa = document.getElementById('login_empresa');
    const inputCorreo = document.getElementById('login_correo');
    const inputPassword = document.getElementById('login_password');

    if (!inputEmpresa || !inputCorreo || !inputPassword) {
        console.error('Faltan campos requeridos en el formulario de login.');
        mostrarErrorLogin('El correo o la contraseña no existen');
        return;
    }

    const datosLogin = {
        empresa: inputEmpresa.value.trim(),
        correo: inputCorreo.value.trim(),
        password: inputPassword.value
    };

    try {
        const respuesta = await fetch('/api/login', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(datosLogin)
        });

        const resultado = await respuesta.json();

        if (respuesta.ok) {
            window.location.href = resultado.redirect || '/inventario.html';
        } else {
            // Si la cuenta no existe o no es reconocida, muestra exactamente este mensaje
            mostrarErrorLogin('El correo o la contraseña no existen');
        }
    } catch (error) {
        console.error('Error:', error);
        mostrarErrorLogin('El correo o la contraseña no existen');
    }
});
