# encoding: UTF-8
require 'json'
Sketchup.require 'paracatu_madeiras/desenho'
Sketchup.require 'paracatu_madeiras/colocar'
Sketchup.require 'paracatu_madeiras/janela'

module ParacatuMadeiras
  unless file_loaded?(__FILE__)
    abrir = UI::Command.new('Paracatu Madeiras') { Janela.abrir }
    abrir.tooltip = 'Paracatu Madeiras'
    abrir.status_bar_text = 'Abre os módulos, as medidas e o envio para a produção.'
    icone = File.join(File.dirname(__FILE__), 'icone.svg')
    abrir.small_icon = abrir.large_icon = icone
    menu = UI.menu('Extensions').add_submenu('Paracatu Madeiras')
    menu.add_item(abrir)
    menu.add_item('Endereço do sistema') { Janela.trocar_endereco }
    barra = UI::Toolbar.new('Paracatu Madeiras')
    barra.add_item(abrir)
    barra.get_last_state == TB_NEVER_SHOWN ? barra.show : barra.restore
    UI.add_context_menu_handler do |m|
      m.add_item('Medidas do módulo (Paracatu)') { Janela.abrir } if Desenho.escolhidos(Sketchup.active_model).any?
    end
    Sketchup.add_observer(Janela::DoPrograma.new)
    file_loaded(__FILE__)
  end
end
