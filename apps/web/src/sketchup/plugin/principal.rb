# encoding: UTF-8
require 'json'
Sketchup.require 'paracatu_madeiras/desenho'
Sketchup.require 'paracatu_madeiras/colocar'
Sketchup.require 'paracatu_madeiras/janela'

module ParacatuMadeiras
  unless file_loaded?(__FILE__)
    botao = lambda do |nome, icone, texto, &faz|
      c = UI::Command.new(nome, &faz)
      c.tooltip = nome
      c.status_bar_text = texto
      c.small_icon = c.large_icon = File.join(File.dirname(__FILE__), "#{icone}.svg")
      c
    end
    abrir = botao.call('Paracatu Madeiras', 'icone', 'Abre a janela da Paracatu Madeiras.') { Janela.abrir }
    grupos = [
      [['Módulos', 'modulos', 'Escolher um módulo e colocar no desenho.', 'mods'], ['Medidas do módulo', 'medidas', 'Mudar as medidas e a montagem do módulo escolhido.', 'medidas'], ['Peças', 'pecas', 'Ver e mudar as peças do módulo escolhido.', 'pecas']],
      [['Cores', 'cores', 'Trocar a cor da caixa, das frentes e das fitas.', 'cores'], ['Puxadores', 'puxadores', 'Trocar o puxador.', 'puxs']],
      [['Abrir ou fechar as portas', 'portas', 'Mostra os módulos por dentro.', 'v-aberto'], ['Mostrar as medidas', 'cotas', 'Põe ou tira as medidas dos módulos no desenho.', 'v-cotas']],
      [['Orçamento', 'orcamento', 'Quanto o projeto custa.', 'orcamento'], ['Mandar para a produção', 'producao', 'Gera as peças no sistema da fábrica.', 'produzir']]
    ].map { |g| g.map { |nome, icone, texto, aba| botao.call(nome, icone, texto) { Janela.ir(aba) } } }
    menu = UI.menu('Extensions').add_submenu('Paracatu Madeiras')
    menu.add_item(abrir)
    grupos.each { |g| g.each { |c| menu.add_item(c) } }
    menu.add_item('Endereço do sistema') { Janela.trocar_endereco }
    barra = UI::Toolbar.new('Paracatu Madeiras')
    barra.add_item(abrir)
    grupos.each do |g|
      barra.add_separator
      g.each { |c| barra.add_item(c) }
    end
    barra.get_last_state == TB_NEVER_SHOWN ? barra.show : barra.restore
    UI.add_context_menu_handler do |m|
      if Desenho.escolhidos(Sketchup.active_model).any?
        s = m.add_submenu('Paracatu Madeiras')
        [['Medidas', 'medidas'], ['Peças', 'pecas'], ['Cores', 'cores'], ['Puxador', 'puxs']].each { |t, aba| s.add_item(t) { Janela.ir(aba) } }
      end
    end
    Sketchup.add_observer(Janela::DoPrograma.new)
    file_loaded(__FILE__)
  end
end
